"""Etomes studio APIs: apps, folders, immutable versions and rolling memory."""

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from models.app_memory_summaries import AppMemorySummaries
from models.app_versions import AppVersions
from models.apps import Apps
from models.connectors import Connectors
from models.folders import Folders
from models.version_feedbacks import VersionFeedbacks
from models.version_reports import VersionReports
from models.version_stats import VersionStats
from services.studio_project import (
    ProjectError,
    extract_files,
    extract_title,
    summarize_changes,
    validate_project,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/studio", tags=["studio"])

RECENT_TURNS = 3
SUMMARY_MAX_CHARS = 1200
RECENT_PROMPT_CHARS = 180
SUMMARY_MODEL = "deepseek-v4-flash"


def _iso(value: Optional[datetime]) -> str:
    return value.isoformat() if value else ""


def _version_labels(rows: list[tuple[int, Optional[str]]]) -> dict[int, str]:
    """Number versions for display: user edits become minor versions (2 -> 2.1 -> 2.2)."""
    labels: dict[int, str] = {}
    major = 0
    minor = 0
    for version_id, source in rows:
        if source == "edit" and major > 0:
            minor += 1
            labels[version_id] = f"{major}.{minor}"
        else:
            major += 1
            minor = 0
            labels[version_id] = str(major)
    return labels


async def _label_rows(db: AsyncSession, app_ids: list[int]) -> dict[int, list[tuple[int, Optional[str]]]]:
    """Ordered (version_id, source) pairs per app, the minimal input for version numbering."""
    if not app_ids:
        return {}
    stmt = (
        select(AppVersions.app_id, AppVersions.id, VersionStats.source)
        .outerjoin(VersionStats, VersionStats.version_id == AppVersions.id)
        .where(AppVersions.app_id.in_(app_ids))
        .order_by(AppVersions.app_id, AppVersions.iteration, AppVersions.id)
    )
    grouped: dict[int, list[tuple[int, Optional[str]]]] = {}
    for app_id, version_id, source in (await db.execute(stmt)).all():
        grouped.setdefault(int(app_id), []).append((int(version_id), source))
    return grouped


async def _labels_for_app(db: AsyncSession, app_id: int) -> dict[int, str]:
    grouped = await _label_rows(db, [app_id])
    return _version_labels(grouped.get(app_id, []))


async def _latest_labels(db: AsyncSession, app_ids: list[int]) -> dict[int, str]:
    latest: dict[int, str] = {}
    for app_id, rows in (await _label_rows(db, app_ids)).items():
        latest[app_id] = _version_labels(rows)[rows[-1][0]]
    return latest


def _app_dict(app: Apps, latest_label: Optional[str] = None) -> dict[str, Any]:
    return {
        "id": app.id,
        "title": app.title,
        "prompt": app.prompt,
        "favorite": bool(app.favorite),
        "folderId": app.folder_id,
        "mode": app.mode or "online",
        "workdir": app.workdir or "",
        "remoteHost": app.remote_host or "",
        "permission": app.permission or "manual",
        "latestIteration": app.latest_iteration or 0,
        "latestLabel": latest_label or str(app.latest_iteration or 0),
        "createdAt": _iso(app.created_at),
        "updatedAt": _iso(app.updated_at),
    }


def _version_dict(v: AppVersions, label: Optional[str] = None) -> dict[str, Any]:
    try:
        files = json.loads(v.files) if v.files else []
    except json.JSONDecodeError:
        files = []
    if not files and v.html:
        files = [{"path": "index.html", "content": v.html}]
    try:
        changes = json.loads(v.changes) if v.changes else None
    except json.JSONDecodeError:
        changes = None
    return {
        "id": v.id,
        "appId": v.app_id,
        "html": v.html,
        "brief": v.brief,
        "prompt": v.prompt,
        "iteration": v.iteration,
        "label": label or str(v.iteration),
        "createdAt": _iso(v.created_at),
        "files": files,
        "changes": changes,
        "usage": {
            "promptTokens": v.prompt_tokens or 0,
            "completionTokens": v.completion_tokens or 0,
            "totalTokens": v.total_tokens or 0,
            "estimated": bool(v.tokens_estimated),
        },
    }


async def _latest_version(db: AsyncSession, app_id: int) -> Optional[AppVersions]:
    stmt = (
        select(AppVersions)
        .where(AppVersions.app_id == app_id)
        .order_by(AppVersions.iteration.desc(), AppVersions.id.desc())
        .limit(1)
    )
    return (await db.scalars(stmt)).first()


async def _get_app(db: AsyncSession, app_id: int) -> Apps:
    if app_id <= 0:
        raise HTTPException(status_code=400, detail="无效的应用 ID")
    app = await db.get(Apps, app_id)
    if app is None:
        raise HTTPException(status_code=404, detail="应用不存在")
    return app


# ---------- apps ----------


@router.get("/apps")
async def list_apps(db: AsyncSession = Depends(get_db)):
    apps = (await db.scalars(select(Apps).order_by(Apps.updated_at.desc()).limit(500))).all()
    labels = await _latest_labels(db, [a.id for a in apps])
    return [_app_dict(a, labels.get(a.id)) for a in apps]


@router.get("/apps/{app_id}")
async def get_app(app_id: int, db: AsyncSession = Depends(get_db)):
    app = await _get_app(db, app_id)
    latest = await _latest_version(db, app_id)
    labels = await _labels_for_app(db, app_id)
    latest_label = labels.get(latest.id) if latest else None
    data = _app_dict(app, latest_label)
    data["latestVersion"] = _version_dict(latest, latest_label) if latest else None
    return data


VALID_MODES = {"online", "local", "remote"}
VALID_PERMISSIONS = {"manual", "auto", "full"}


def _normalize_permission(permission: Optional[str], mode: str) -> str:
    """Local / remote projects need an explicit approval level; online projects do not use one."""
    if mode == "online":
        return "manual"
    value = (permission or "manual").strip().lower()
    if value not in VALID_PERMISSIONS:
        raise HTTPException(status_code=400, detail="无效的权限设置")
    return value


def _normalize_mode(
    mode: Optional[str], workdir: Optional[str], remote_host: Optional[str]
) -> tuple[str, str, str]:
    """Validate a project mode together with the directory it needs."""
    value = (mode or "online").strip().lower()
    if value not in VALID_MODES:
        raise HTTPException(status_code=400, detail="无效的项目模式")
    directory = (workdir or "").strip()[:500]
    host = (remote_host or "").strip()[:200]
    if value == "online":
        return value, "", ""
    if not directory:
        raise HTTPException(status_code=400, detail="本地/远程模式需要填写代码目录")
    if value == "remote" and not host:
        raise HTTPException(status_code=400, detail="远程模式需要填写服务器地址（或 WSL 主机名）")
    return value, directory, host if value == "remote" else ""


class AppPatch(BaseModel):
    title: Optional[str] = None
    favorite: Optional[bool] = None
    folderId: Optional[int] = None
    mode: Optional[str] = None
    workdir: Optional[str] = None
    remoteHost: Optional[str] = None
    permission: Optional[str] = None


@router.patch("/apps/{app_id}")
async def patch_app(app_id: int, body: AppPatch, db: AsyncSession = Depends(get_db)):
    fields = body.model_fields_set
    if not fields:
        raise HTTPException(status_code=400, detail="至少需要一个字段")
    app = await _get_app(db, app_id)
    if "title" in fields:
        title = (body.title or "").strip()
        if not 1 <= len(title) <= 60:
            raise HTTPException(status_code=400, detail="标题需为 1–60 字")
        app.title = title
    if "favorite" in fields:
        if body.favorite is None:
            raise HTTPException(status_code=400, detail="favorite 必须为布尔值")
        app.favorite = body.favorite
    if "folderId" in fields:
        if body.folderId is not None:
            if body.folderId <= 0 or await db.get(Folders, body.folderId) is None:
                raise HTTPException(status_code=400, detail="文件夹不存在")
        app.folder_id = body.folderId
    if "mode" in fields:
        mode, workdir, host = _normalize_mode(body.mode, body.workdir, body.remoteHost)
        app.mode = mode
        app.workdir = workdir
        app.remote_host = host
        app.permission = _normalize_permission(body.permission, mode)
    await db.commit()
    return {"ok": True}


class SwitchModeRequest(BaseModel):
    mode: str
    workdir: Optional[str] = None
    remoteHost: Optional[str] = None
    permission: Optional[str] = None


@router.post("/apps/{app_id}/mode")
async def switch_mode(app_id: int, body: SwitchModeRequest, db: AsyncSession = Depends(get_db)):
    """Switch a project's mode; moving off online mode returns the files to write locally."""
    app = await _get_app(db, app_id)
    mode, workdir, host = _normalize_mode(body.mode, body.workdir, body.remoteHost)
    previous = app.mode or "online"
    app.mode = mode
    app.workdir = workdir
    app.remote_host = host
    app.permission = _normalize_permission(body.permission, mode)
    app.updated_at = datetime.now(timezone.utc)
    await db.commit()
    latest = await _latest_version(db, app_id)
    files = _version_dict(latest)["files"] if latest else []
    labels = await _labels_for_app(db, app_id)
    label = labels.get(latest.id) if latest else None
    return {
        "app": _app_dict(app, label),
        "previousMode": previous,
        "files": files if mode != "online" else [],
    }


@router.delete("/apps/{app_id}")
async def delete_app(app_id: int, db: AsyncSession = Depends(get_db)):
    await _get_app(db, app_id)
    await db.execute(delete(VersionFeedbacks).where(VersionFeedbacks.app_id == app_id))
    await db.execute(delete(VersionStats).where(VersionStats.app_id == app_id))
    await db.execute(delete(VersionReports).where(VersionReports.app_id == app_id))
    await db.execute(delete(AppVersions).where(AppVersions.app_id == app_id))
    await db.execute(delete(AppMemorySummaries).where(AppMemorySummaries.app_id == app_id))
    await db.execute(delete(Apps).where(Apps.id == app_id))
    await db.commit()
    return {"ok": True}


# ---------- folders ----------


class FolderCreate(BaseModel):
    name: str


@router.get("/folders")
async def list_folders(db: AsyncSession = Depends(get_db)):
    folders = (await db.scalars(select(Folders).order_by(Folders.id))).all()
    return [{"id": f.id, "name": f.name, "createdAt": _iso(f.created_at)} for f in folders]


@router.post("/folders")
async def create_folder(body: FolderCreate, db: AsyncSession = Depends(get_db)):
    name = body.name.strip()
    if not 1 <= len(name) <= 40:
        raise HTTPException(status_code=400, detail="文件夹名称需为 1–40 字")
    folder = Folders(name=name)
    db.add(folder)
    await db.commit()
    return {"id": folder.id, "name": folder.name, "createdAt": _iso(folder.created_at)}


# ---------- versions ----------


class UsageIn(BaseModel):
    promptTokens: int = 0
    completionTokens: int = 0
    totalTokens: int = 0
    estimated: bool = True


class FileIn(BaseModel):
    path: str
    content: str


class TestResultIn(BaseModel):
    name: str
    passed: bool
    message: str = ""


class PlanStepIn(BaseModel):
    title: str
    done: bool = False


class ReportIn(BaseModel):
    thinking: str = ""
    plan: list[PlanStepIn] = []
    summary: str = ""
    tests: list[TestResultIn] = []


class SaveVersionRequest(BaseModel):
    appId: Optional[int] = None
    prompt: str
    rawOutput: Optional[str] = None
    files: Optional[list[FileIn]] = None
    brief: Optional[str] = None
    usage: UsageIn = UsageIn()
    durationMs: Optional[int] = None
    source: str = "ai"
    report: Optional[ReportIn] = None
    mode: Optional[str] = None
    workdir: Optional[str] = None
    remoteHost: Optional[str] = None
    permission: Optional[str] = None


def _report_dict(r: Optional[VersionReports]) -> Optional[dict[str, Any]]:
    if r is None:
        return None

    def _load(text: Optional[str]) -> list[Any]:
        try:
            value = json.loads(text) if text else []
        except json.JSONDecodeError:
            return []
        return value if isinstance(value, list) else []

    return {
        "thinking": r.thinking or "",
        "plan": _load(r.plan),
        "summary": r.summary or "",
        "tests": _load(r.tests),
        "testsPassed": r.tests_passed,
    }


VALID_SOURCES = {"ai", "restore", "edit"}
VALID_RATINGS = {"up", "down"}


def _change_stats(changes_json: Optional[str]) -> Optional[dict[str, int]]:
    if not changes_json:
        return None
    try:
        changes = json.loads(changes_json)
    except json.JSONDecodeError:
        return None
    return {
        "files": len(changes.get("files", [])),
        "additions": int(changes.get("additions", 0)),
        "deletions": int(changes.get("deletions", 0)),
    }


@router.get("/apps/{app_id}/versions")
async def list_versions(app_id: int, db: AsyncSession = Depends(get_db)):
    """Lightweight version history (no file contents) used to rebuild the conversation."""
    await _get_app(db, app_id)
    labels = await _labels_for_app(db, app_id)
    stmt = (
        select(AppVersions, VersionStats)
        .outerjoin(VersionStats, VersionStats.version_id == AppVersions.id)
        .where(AppVersions.app_id == app_id)
        .order_by(AppVersions.iteration, AppVersions.id)
    )
    reports = {
        r.version_id: r
        for r in (await db.scalars(select(VersionReports).where(VersionReports.app_id == app_id))).all()
    }
    result = []
    for version, stats in (await db.execute(stmt)).all():
        result.append(
            {
                "id": version.id,
                "iteration": version.iteration,
                "label": labels.get(version.id, str(version.iteration)),
                "prompt": version.prompt,
                "brief": version.brief,
                "createdAt": _iso(version.created_at),
                "usage": {
                    "promptTokens": version.prompt_tokens or 0,
                    "completionTokens": version.completion_tokens or 0,
                    "totalTokens": version.total_tokens or 0,
                    "estimated": bool(version.tokens_estimated),
                },
                "changeStats": _change_stats(version.changes),
                "durationMs": stats.duration_ms if stats else None,
                "rating": stats.rating if stats else None,
                "source": stats.source if stats else None,
                "report": _report_dict(reports.get(version.id)),
            }
        )
    return result


@router.get("/versions/{version_id}")
async def get_version(version_id: int, db: AsyncSession = Depends(get_db)):
    version = await db.get(AppVersions, version_id)
    if version is None:
        raise HTTPException(status_code=404, detail="版本不存在")
    labels = await _labels_for_app(db, version.app_id)
    return _version_dict(version, labels.get(version.id))


class RatingRequest(BaseModel):
    rating: Optional[str] = None


@router.patch("/versions/{version_id}/rating")
async def rate_version(version_id: int, body: RatingRequest, db: AsyncSession = Depends(get_db)):
    if body.rating is not None and body.rating not in VALID_RATINGS:
        raise HTTPException(status_code=400, detail="rating 只能是 up、down 或 null")
    version = await db.get(AppVersions, version_id)
    if version is None:
        raise HTTPException(status_code=404, detail="版本不存在")
    stats = (await db.scalars(select(VersionStats).where(VersionStats.version_id == version_id))).first()
    if stats is None:
        db.add(VersionStats(app_id=version.app_id, version_id=version_id, rating=body.rating))
    else:
        stats.rating = body.rating
    await db.commit()
    return {"ok": True, "rating": body.rating}


# ---------- connectors ----------

CONNECTOR_NAMES = {"github": "GitHub", "gitee": "Gitee", "email": "邮箱", "feishu": "飞书", "dingtalk": "钉钉"}
WEBHOOK_PREFIX = {
    "feishu": "https://open.feishu.cn/open-apis/bot/v2/hook/",
    "dingtalk": "https://oapi.dingtalk.com/robot/send?access_token=",
}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ConnectorIn(BaseModel):
    provider: str
    credential: str


def _connector_dict(c: Connectors) -> dict[str, Any]:
    stamp = c.updated_at or c.created_at
    return {
        "id": c.id,
        "provider": c.provider,
        "account": c.account,
        "connectedAt": stamp.isoformat() if stamp else None,
    }


def _webhook_body(provider: str, text: str) -> dict[str, Any]:
    if provider == "feishu":
        return {"msg_type": "text", "content": {"text": text}}
    return {"msgtype": "text", "text": {"content": text}}


def _webhook_ok(provider: str, payload: dict[str, Any]) -> bool:
    if provider == "feishu":
        return payload.get("code", payload.get("StatusCode")) == 0
    return payload.get("errcode") == 0


async def _verify_connector(provider: str, credential: str) -> str:
    name = CONNECTOR_NAMES[provider]
    if provider == "email":
        if not EMAIL_RE.match(credential):
            raise HTTPException(status_code=400, detail="邮箱格式不正确")
        return credential
    if provider in WEBHOOK_PREFIX and not credential.startswith(WEBHOOK_PREFIX[provider]):
        raise HTTPException(status_code=400, detail=f"请填写以 {WEBHOOK_PREFIX[provider]} 开头的{name}机器人 Webhook")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            if provider == "github":
                r = await client.get(
                    "https://api.github.com/user",
                    headers={"Authorization": f"Bearer {credential}", "Accept": "application/vnd.github+json"},
                )
                if r.status_code != 200:
                    raise HTTPException(status_code=400, detail="GitHub Token 无效或已过期")
                return r.json().get("login") or "GitHub 用户"
            if provider == "gitee":
                r = await client.get("https://gitee.com/api/v5/user", params={"access_token": credential})
                if r.status_code != 200:
                    raise HTTPException(status_code=400, detail="Gitee 私人令牌无效或已过期")
                return r.json().get("login") or "Gitee 用户"
            r = await client.post(credential, json=_webhook_body(provider, "Etomes 连接成功，之后生成新版本会在此通知。"))
            payload = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
            if r.status_code != 200 or not _webhook_ok(provider, payload):
                msg = payload.get("msg") or payload.get("errmsg") or f"HTTP {r.status_code}"
                raise HTTPException(status_code=400, detail=f"{name}机器人校验失败：{msg}")
            return f"{name}群机器人"
    except httpx.HTTPError as exc:
        logger.warning("connector verify failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"无法连接到 {name}，请稍后重试") from exc


async def _send_webhooks(targets: list[tuple[str, str]], text: str) -> None:
    async with httpx.AsyncClient(timeout=8) as client:
        for provider, url in targets:
            try:
                await client.post(url, json=_webhook_body(provider, text))
            except httpx.HTTPError as exc:
                logger.warning("webhook notify failed (%s): %s", provider, exc)


async def _schedule_webhook_notice(db: AsyncSession, text: str) -> None:
    rows = (await db.scalars(select(Connectors).where(Connectors.provider.in_(list(WEBHOOK_PREFIX))))).all()
    targets = [(c.provider, c.credential) for c in rows]
    if targets:
        asyncio.create_task(_send_webhooks(targets, text))


@router.get("/connectors")
async def list_connectors(db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(Connectors).order_by(Connectors.id))).all()
    return [_connector_dict(c) for c in rows]


@router.post("/connectors")
async def save_connector(body: ConnectorIn, db: AsyncSession = Depends(get_db)):
    provider = body.provider.strip().lower()
    credential = body.credential.strip()
    if provider not in CONNECTOR_NAMES:
        raise HTTPException(status_code=400, detail="不支持的连接器")
    if not credential or len(credential) > 500:
        raise HTTPException(status_code=400, detail="请填写有效的凭据（不超过 500 字符）")
    account = await _verify_connector(provider, credential)
    existing = (await db.scalars(select(Connectors).where(Connectors.provider == provider))).first()
    if existing is None:
        existing = Connectors(provider=provider, account=account, credential=credential)
        db.add(existing)
    else:
        existing.account = account
        existing.credential = credential
    await db.commit()
    await db.refresh(existing)
    return _connector_dict(existing)


@router.delete("/connectors/{connector_id}")
async def delete_connector(connector_id: int, db: AsyncSession = Depends(get_db)):
    await db.execute(delete(Connectors).where(Connectors.id == connector_id))
    await db.commit()
    return {"ok": True}


class FeedbackRequest(BaseModel):
    category: Optional[str] = None
    content: str


@router.post("/versions/{version_id}/feedback")
async def submit_feedback(version_id: int, body: FeedbackRequest, db: AsyncSession = Depends(get_db)):
    content = body.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="反馈内容不能为空")
    if len(content) > 2000:
        raise HTTPException(status_code=400, detail="反馈内容不能超过 2000 字")
    version = await db.get(AppVersions, version_id)
    if version is None:
        raise HTTPException(status_code=404, detail="版本不存在")
    category = (body.category or "其他").strip()[:50] or "其他"
    feedback = VersionFeedbacks(
        app_id=version.app_id, version_id=version_id, category=category, content=content
    )
    db.add(feedback)
    await db.commit()
    await db.refresh(feedback)
    return {"ok": True, "id": feedback.id}


@router.post("/versions")
async def save_version(body: SaveVersionRequest, db: AsyncSession = Depends(get_db)):
    prompt = body.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="需求不能为空")
    if body.source not in VALID_SOURCES:
        raise HTTPException(status_code=400, detail="无效的版本来源")
    try:
        if body.files is not None:
            files = [{"path": f.path, "content": f.content} for f in body.files]
        elif body.rawOutput:
            files = extract_files(body.rawOutput)
        else:
            raise ProjectError("缺少工程内容")
        validate_project(files)
    except ProjectError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    html = next(f["content"] for f in files if f["path"] == "index.html")
    title = extract_title(html, prompt[:20])
    previous_files: list[dict[str, str]] = []
    brief = body.brief
    if body.appId:
        app = await _get_app(db, body.appId)
        latest = await _latest_version(db, app.id)
        if latest is None:
            raise HTTPException(status_code=404, detail="未找到该应用，无法迭代")
        previous_files = _version_dict(latest)["files"]
        iteration = latest.iteration + 1
        brief = brief or latest.brief
    else:
        mode, workdir, remote_host = _normalize_mode(body.mode, body.workdir, body.remoteHost)
        app = Apps(
            title=title,
            prompt=prompt,
            favorite=False,
            latest_iteration=0,
            mode=mode,
            workdir=workdir,
            remote_host=remote_host,
            permission=_normalize_permission(body.permission, mode),
        )
        db.add(app)
        await db.flush()
        iteration = 1

    changes = summarize_changes(previous_files, files)
    version = AppVersions(
        app_id=app.id,
        html=html,
        brief=brief,
        prompt=prompt,
        iteration=iteration,
        files=json.dumps(files, ensure_ascii=False),
        changes=json.dumps(changes, ensure_ascii=False),
        prompt_tokens=body.usage.promptTokens,
        completion_tokens=body.usage.completionTokens,
        total_tokens=body.usage.totalTokens,
        tokens_estimated=body.usage.estimated,
    )
    db.add(version)
    await db.flush()
    duration = max(0, body.durationMs) if body.durationMs is not None else None
    db.add(VersionStats(app_id=app.id, version_id=version.id, duration_ms=duration, source=body.source))
    report_row: Optional[VersionReports] = None
    if body.report is not None:
        rep = body.report
        report_row = VersionReports(
            app_id=app.id,
            version_id=version.id,
            thinking=rep.thinking[:8000],
            plan=json.dumps([s.model_dump() for s in rep.plan[:12]], ensure_ascii=False),
            summary=rep.summary[:6000],
            tests=json.dumps([t.model_dump() for t in rep.tests[:50]], ensure_ascii=False),
            tests_passed=bool(rep.tests) and all(t.passed for t in rep.tests),
        )
        db.add(report_row)
    app.title = title
    app.latest_iteration = iteration
    app.updated_at = datetime.now(timezone.utc)
    await db.commit()
    labels = await _labels_for_app(db, app.id)
    label = labels.get(version.id, str(iteration))
    data = _version_dict(version, label)
    data.update(
        {"durationMs": duration, "rating": None, "source": body.source, "report": _report_dict(report_row)}
    )
    if body.source == "ai":
        await _schedule_webhook_notice(db, f"Etomes：「{app.title}」已生成 v{label} 版本")
    return {"app": _app_dict(app, label), "version": data}


# ---------- rolling memory ----------


class MemoryRequest(BaseModel):
    appId: int


def _clean_prompt(text: str, limit: int) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _heuristic_summary(old: str, turns: list[tuple[int, str]]) -> str:
    points = [f"第{i}轮：{_clean_prompt(p, 120)}" for i, p in turns]
    merged = (old + "\n" if old else "") + "\n".join(points)
    return merged[-SUMMARY_MAX_CHARS:]


async def _llm_summary(old: str, turns: list[tuple[int, str]]) -> str:
    from schemas.aihub import ChatMessage, GenTxtRequest
    from services.aihub import AIHubService

    history = "\n".join(f"第{i}轮需求：{_clean_prompt(p, 600)}" for i, p in turns)
    request = GenTxtRequest(
        model=SUMMARY_MODEL,
        max_tokens=400,
        messages=[
            ChatMessage(
                role="system",
                content=(
                    "你是产品需求记忆压缩器。合并旧摘要与新增历史需求，保留产品目标、已确认功能、"
                    "视觉/交互约束和已放弃方案。不得臆造，不写代码，不超过 500 字，直接输出要点。"
                ),
            ),
            ChatMessage(role="user", content=f"旧摘要：\n{old or '（无）'}\n\n新增历史：\n{history}"),
        ],
    )
    response = await AIHubService().gentxt(request)
    content = (response.content or "").strip()
    if not content:
        raise ValueError("empty summary")
    return content[:SUMMARY_MAX_CHARS]


@router.post("/memory")
async def build_memory(body: MemoryRequest, db: AsyncSession = Depends(get_db)):
    await _get_app(db, body.appId)
    rows = (
        await db.execute(
            select(AppVersions.iteration, AppVersions.prompt)
            .where(AppVersions.app_id == body.appId)
            .order_by(AppVersions.iteration, AppVersions.id)
        )
    ).all()
    turns = [(int(r[0]), str(r[1])) for r in rows]
    max_iteration = turns[-1][0] if turns else 0
    stored = (
        await db.scalars(select(AppMemorySummaries).where(AppMemorySummaries.app_id == body.appId))
    ).first()
    old_summary = stored.summary if stored else ""
    covered = stored.covered_iteration if stored else 0
    compressible_until = max(0, max_iteration - RECENT_TURNS)
    pending = [t for t in turns if covered < t[0] <= compressible_until]
    await db.commit()

    summary = old_summary
    compressed = False
    if pending:
        try:
            summary = await _llm_summary(old_summary, pending)
        except Exception as exc:  # noqa: BLE001 - memory must never block generation
            logger.warning("memory summary fallback: %s", exc)
            summary = _heuristic_summary(old_summary, pending)
        compressed = True
        row = (
            await db.scalars(select(AppMemorySummaries).where(AppMemorySummaries.app_id == body.appId))
        ).first()
        if row is None:
            db.add(
                AppMemorySummaries(app_id=body.appId, summary=summary, covered_iteration=compressible_until)
            )
        else:
            row.summary = summary
            row.covered_iteration = compressible_until
        await db.commit()

    recent = [t for t in turns if t[0] > compressible_until][-RECENT_TURNS:]
    parts: list[str] = []
    if summary:
        parts.append(f"【历史需求摘要】\n{summary}")
    if recent:
        parts.append(
            "【最近修改记录】\n" + "\n".join(f"- 第{i}轮：{_clean_prompt(p, RECENT_PROMPT_CHARS)}" for i, p in recent)
        )
    return {
        "memory": "\n\n".join(parts),
        "recentTurns": len(recent),
        "hasSummary": bool(summary),
        "compressed": compressed,
        "coveredIteration": compressible_until if pending else covered,
    }

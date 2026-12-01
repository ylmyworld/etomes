"""Etomes studio APIs: apps, folders, immutable versions and rolling memory."""

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from models.app_memory_summaries import AppMemorySummaries
from models.app_versions import AppVersions
from models.apps import Apps
from models.folders import Folders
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


def _app_dict(app: Apps) -> dict[str, Any]:
    return {
        "id": app.id,
        "title": app.title,
        "prompt": app.prompt,
        "favorite": bool(app.favorite),
        "folderId": app.folder_id,
        "latestIteration": app.latest_iteration or 0,
        "createdAt": _iso(app.created_at),
        "updatedAt": _iso(app.updated_at),
    }


def _version_dict(v: AppVersions) -> dict[str, Any]:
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
    return [_app_dict(a) for a in apps]


@router.get("/apps/{app_id}")
async def get_app(app_id: int, db: AsyncSession = Depends(get_db)):
    app = await _get_app(db, app_id)
    latest = await _latest_version(db, app_id)
    data = _app_dict(app)
    data["latestVersion"] = _version_dict(latest) if latest else None
    return data


class AppPatch(BaseModel):
    title: Optional[str] = None
    favorite: Optional[bool] = None
    folderId: Optional[int] = None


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
    await db.commit()
    return {"ok": True}


@router.delete("/apps/{app_id}")
async def delete_app(app_id: int, db: AsyncSession = Depends(get_db)):
    await _get_app(db, app_id)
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


class SaveVersionRequest(BaseModel):
    appId: Optional[int] = None
    prompt: str
    rawOutput: str
    brief: Optional[str] = None
    usage: UsageIn = UsageIn()


@router.post("/versions")
async def save_version(body: SaveVersionRequest, db: AsyncSession = Depends(get_db)):
    prompt = body.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="需求不能为空")
    try:
        files = extract_files(body.rawOutput)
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
        app = Apps(title=title, prompt=prompt, favorite=False, latest_iteration=0)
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
    app.title = title
    app.latest_iteration = iteration
    app.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return {"app": _app_dict(app), "version": _version_dict(version)}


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

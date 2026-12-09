"""Project protocol helpers for Etomes: FILE extraction, strict validation and line diff."""

import json
import re
from typing import Any

REQUIRED_FILES = [
    "package.json",
    "index.html",
    "tsconfig.json",
    "vite.config.ts",
    "src/vite-env.d.ts",
    "src/main.tsx",
    "src/App.tsx",
    "src/index.css",
]
MIN_FILES = 10
MAX_FILES = 16
MAX_SUPPORT_FILES = 8
MAX_PATH_LEN = 200
MAX_FILE_CHARS = 120_000
MAX_TOTAL_CHARS = 500_000
EXTRA_EXTS = (".ts", ".tsx", ".css", ".json")
ALLOWED_SCRIPTS = {"dev", "build", "preview"}
ALLOWED_DEPS = {"react", "react-dom"}
ALLOWED_DEV_DEPS = {"vite", "@vitejs/plugin-react", "typescript", "@types/react", "@types/react-dom"}

DIFF_CELL_LIMIT = 40_000
DIFF_CONTEXT = 2
DIFF_MAX_LINES = 300

_FILE_BLOCK = re.compile(
    r"^FILE:[ \t]*(?P<path>[^\n]+?)[ \t]*\n```[^\n]*\n(?P<body>.*?)\n```[ \t]*$",
    re.S | re.M,
)
_FILE_HEADER = re.compile(r"^FILE:[ \t]*\S", re.M)
_DRIVE = re.compile(r"^[A-Za-z]:")


class ProjectError(ValueError):
    """Raised when generated output violates the project protocol."""


def is_safe_project_path(path: str) -> bool:
    if not path or len(path) > MAX_PATH_LEN or path != path.strip():
        return False
    if path.startswith("/") or "\\" in path or "\0" in path or _DRIVE.match(path):
        return False
    return all(seg not in ("", ".", "..") for seg in path.split("/"))


def extract_files(raw: str) -> list[dict[str, str]]:
    """Extract FILE blocks; raise when the output looks truncated."""
    files: list[dict[str, str]] = []
    seen: set[str] = set()
    last_end = 0
    for match in _FILE_BLOCK.finditer(raw):
        last_end = match.end()
        path = match.group("path").strip().strip("`")
        if path in seen or not is_safe_project_path(path):
            continue
        seen.add(path)
        files.append({"path": path, "content": match.group("body").strip()})
    if _FILE_HEADER.search(raw[last_end:]):
        raise ProjectError("模型输出在文件中途被截断（超出 token 上限），本轮未保存版本，请简化需求后重试。")
    return files


def _check_package_json(content: str) -> None:
    try:
        pkg = json.loads(content)
    except json.JSONDecodeError as exc:
        raise ProjectError(f"package.json 不是合法 JSON：{exc.msg}") from exc
    if not isinstance(pkg, dict):
        raise ProjectError("package.json 根节点必须是对象")
    scripts = pkg.get("scripts") or {}
    if not isinstance(scripts, dict) or not set(scripts) <= ALLOWED_SCRIPTS:
        raise ProjectError("package.json scripts 仅允许 dev/build/preview")
    if any(not isinstance(v, str) for v in scripts.values()):
        raise ProjectError("package.json scripts 的值必须是字符串")
    deps = pkg.get("dependencies") or {}
    if not isinstance(deps, dict) or set(deps) != ALLOWED_DEPS:
        raise ProjectError("dependencies 必须且只能包含 react、react-dom")
    dev = pkg.get("devDependencies") or {}
    if not isinstance(dev, dict) or set(dev) != ALLOWED_DEV_DEPS:
        raise ProjectError(
            "devDependencies 必须且只能包含 vite、@vitejs/plugin-react、typescript、@types/react、@types/react-dom"
        )


def is_doc_path(path: str) -> bool:
    return path.startswith("docs/") and path.endswith(".md")


def is_test_path(path: str) -> bool:
    return path.startswith("tests/") and path.endswith(".test.ts")


def validate_project(files: list[dict[str, str]], require_tests: bool = False) -> None:
    """Validate a generated project; docs/*.md and tests/*.test.ts are counted separately."""
    support = [f for f in files if is_doc_path(f["path"]) or is_test_path(f["path"])]
    count = len(files) - len(support)
    if count < MIN_FILES or count > MAX_FILES:
        raise ProjectError(f"工程代码文件数为 {count}，必须在 {MIN_FILES}–{MAX_FILES} 之间")
    if len(support) > MAX_SUPPORT_FILES:
        raise ProjectError(f"docs/ 与 tests/ 文件合计不能超过 {MAX_SUPPORT_FILES} 个")
    if require_tests:
        if not any(is_doc_path(f["path"]) for f in support):
            raise ProjectError("缺少 docs/ 下的说明文档（.md）")
        if not any(is_test_path(f["path"]) for f in support):
            raise ProjectError("缺少 tests/ 下的测试用例（.test.ts）")
    by_path = {f["path"]: f["content"] for f in files}
    missing = [p for p in REQUIRED_FILES if p not in by_path]
    if missing:
        raise ProjectError(f"缺少必需文件：{'、'.join(missing)}")
    total = 0
    for path, content in by_path.items():
        if not is_safe_project_path(path):
            raise ProjectError(f"不安全的文件路径：{path}")
        if len(content) > MAX_FILE_CHARS:
            raise ProjectError(f"{path} 超过单文件 {MAX_FILE_CHARS} 字符上限")
        total += len(content)
        if (
            path not in REQUIRED_FILES
            and not is_doc_path(path)
            and not is_test_path(path)
            and (not path.startswith("src/") or not path.endswith(EXTRA_EXTS))
        ):
            raise ProjectError(f"额外文件必须位于 src/（TS/TSX/CSS/JSON）、docs/（.md）或 tests/（.test.ts）：{path}")
    if total > MAX_TOTAL_CHARS:
        raise ProjectError(f"工程总大小超过 {MAX_TOTAL_CHARS} 字符上限")

    html = by_path["index.html"]
    if "<html" not in html.lower() or "</html>" not in html.lower():
        raise ProjectError("index.html 必须是完整的 HTML 文档")
    if not re.search(r"id=[\"']root[\"']", html):
        raise ProjectError('index.html 缺少 id="root" 挂载节点')
    if not re.search(r"<script[^>]*type=[\"']module[\"'][^>]*src=[\"']/src/main\.tsx[\"']", html) and not re.search(
        r"<script[^>]*src=[\"']/src/main\.tsx[\"'][^>]*type=[\"']module[\"']", html
    ):
        raise ProjectError("index.html 必须用 module script 引用 /src/main.tsx")

    main = by_path["src/main.tsx"]
    if "createRoot" not in main or not re.search(r"from\s+[\"']\./App(\.tsx)?[\"']", main):
        raise ProjectError("src/main.tsx 必须使用 createRoot 并相对导入 ./App")
    _check_package_json(by_path["package.json"])


def extract_title(html: str, fallback: str) -> str:
    match = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    title = (match.group(1).strip() if match else "") or fallback.strip() or "未命名应用"
    return re.sub(r"\s+", " ", title)[:40]


def _lcs_ops(a: list[str], b: list[str]) -> list[tuple[str, str]]:
    n, m = len(a), len(b)
    if n * m > DIFF_CELL_LIMIT:
        return [("remove", x) for x in a] + [("add", x) for x in b]
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            dp[i][j] = dp[i + 1][j + 1] + 1 if a[i] == b[j] else max(dp[i + 1][j], dp[i][j + 1])
    ops: list[tuple[str, str]] = []
    i = j = 0
    while i < n and j < m:
        if a[i] == b[j]:
            ops.append(("context", a[i]))
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            ops.append(("remove", a[i]))
            i += 1
        else:
            ops.append(("add", b[j]))
            j += 1
    ops.extend(("remove", x) for x in a[i:])
    ops.extend(("add", x) for x in b[j:])
    return ops


def diff_file(old: str, new: str) -> dict[str, Any]:
    a = old.split("\n") if old else []
    b = new.split("\n") if new else []
    pre = 0
    while pre < len(a) and pre < len(b) and a[pre] == b[pre]:
        pre += 1
    suf = 0
    while suf < len(a) - pre and suf < len(b) - pre and a[len(a) - 1 - suf] == b[len(b) - 1 - suf]:
        suf += 1
    ops = (
        [("context", x) for x in a[:pre]]
        + _lcs_ops(a[pre : len(a) - suf], b[pre : len(b) - suf])
        + [("context", x) for x in a[len(a) - suf :]]
    )
    additions = sum(1 for t, _ in ops if t == "add")
    deletions = sum(1 for t, _ in ops if t == "remove")
    changed = [i for i, (t, _) in enumerate(ops) if t != "context"]
    keep = set()
    for idx in changed:
        keep.update(range(max(0, idx - DIFF_CONTEXT), min(len(ops), idx + DIFF_CONTEXT + 1)))
    lines: list[dict[str, str]] = []
    prev = -1
    for idx in sorted(keep):
        if prev >= 0 and idx > prev + 1:
            lines.append({"type": "context", "content": "⋯"})
        t, content = ops[idx]
        lines.append({"type": t, "content": content})
        prev = idx
    truncated = len(lines) > DIFF_MAX_LINES
    result: dict[str, Any] = {"additions": additions, "deletions": deletions, "lines": lines[:DIFF_MAX_LINES]}
    if truncated:
        result["truncated"] = True
    return result


def summarize_changes(old_files: list[dict[str, str]], new_files: list[dict[str, str]]) -> dict[str, Any]:
    old_map = {f["path"]: f["content"] for f in old_files}
    new_map = {f["path"]: f["content"] for f in new_files}
    changes: list[dict[str, Any]] = []
    for path, content in new_map.items():
        if path not in old_map:
            changes.append({"path": path, "status": "added", **diff_file("", content)})
        elif old_map[path] != content:
            changes.append({"path": path, "status": "modified", **diff_file(old_map[path], content)})
    for path, content in old_map.items():
        if path not in new_map:
            changes.append({"path": path, "status": "removed", **diff_file(content, "")})
    return {
        "files": changes,
        "additions": sum(c["additions"] for c in changes),
        "deletions": sum(c["deletions"] for c in changes),
    }

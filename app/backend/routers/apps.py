from fastapi import APIRouter

# Apps are managed only through the studio routes (title/mode/workdir/permission validation lives there).
router = APIRouter(prefix="/api/v1/entities/apps", tags=["apps"])

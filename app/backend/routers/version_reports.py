from fastapi import APIRouter

# Reports are written and read only through the studio routes (owner-scoped).
router = APIRouter(prefix="/api/v1/entities/version_reports", tags=["version_reports"])

from fastapi import APIRouter

# 连接器凭据只通过 /api/v1/studio/connectors 管理（不回传明文凭据），
# 因此这里不暴露通用 CRUD 接口。
router = APIRouter(prefix="/api/v1/entities/connectors", tags=["connectors"])

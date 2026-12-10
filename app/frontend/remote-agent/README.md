# Etomes 远程同步代理

这个零依赖的 Node 代理（需 Node ≥18）运行在服务器或 WSL 上，让 Etomes 在限定的目录内读写项目文件。

## 启动

```bash
node etomes-agent.mjs --root /path/to/project [--port 7788] [--token <至少16位>] [--read-only] [--no-delete]
```

如果不指定令牌，代理会自动生成一个并打印出来。也可以用环境变量 `ETOMES_AGENT_TOKEN` 传入令牌。

## 访问方式

- **WSL**：直接在 WSL 中启动代理，浏览器访问 `http://localhost:7788` 即可。
- **远程服务器**：代理默认只监听 127.0.0.1。请先建立 SSH 隧道，再访问 `http://localhost:7788`：
  ```bash
  ssh -L 7788:127.0.0.1:7788 user@server
  ```
- 页面使用 https 时，浏览器一般只允许访问 localhost 上的 http 代理。

## 安全措施

- 必须携带 Bearer 令牌，认证失败会被限流。
- 可以用 `--origin` 限制允许访问的来源页面。
- 拒绝绝对路径、`..` 和符号链接逃逸，所有操作只能在 `--root` 目录内进行。
- 写入为原子操作，并限制文件大小和数量。

## 测试

```bash
pnpm run test:agent
```

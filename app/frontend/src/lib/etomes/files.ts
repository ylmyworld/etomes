import JSZip from 'jszip';
import type { ProjectFile } from './types';

interface WritableHandle {
  createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
}

/** Write project files into a user-picked local directory, creating sub-folders as needed. */
export async function writeToDirectory(root: FileSystemDirectoryHandle, files: ProjectFile[]): Promise<void> {
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    const name = parts.pop();
    if (!name) continue;
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    const handle = (await dir.getFileHandle(name, { create: true })) as unknown as WritableHandle;
    const writable = await handle.createWritable();
    await writable.write(file.content);
    await writable.close();
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadFile(file: ProjectFile): void {
  const name = file.path.split('/').pop() || 'file.txt';
  triggerDownload(new Blob([file.content], { type: 'text/plain;charset=utf-8' }), name);
}

function safeName(title: string): string {
  return title.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'etomes-app';
}

function buildReadme(title: string, files: ProjectFile[]): string {
  const isReact = files.some((f) => f.path === 'src/main.tsx');
  const list = files.map((f) => `- \`${f.path}\``).join('\n');
  if (!isReact) {
    return `# ${title}\n\n由 Etomes 生成的静态网页工程。\n\n## 使用\n\n直接用浏览器打开 \`index.html\`，或将整个目录部署到任意静态托管服务。\n\n## 文件\n\n${list}\n`;
  }
  return `# ${title}\n\n由 Etomes 生成的 React + TypeScript + Vite 工程。\n\n## 环境要求\n\n- Node.js 20+\n\n## 命令\n\n\`\`\`bash\nnpm install\nnpm run dev      # 本地开发\nnpm run build    # 生产构建\nnpm run preview  # 预览构建产物\n\`\`\`\n\n## 文件\n\n${list}\n`;
}

/** Export every source file plus a generated README; preview build assets are never included. */
export async function exportZip(title: string, files: ProjectFile[]): Promise<void> {
  const zip = new JSZip();
  const root = safeName(title);
  const folder = zip.folder(root)!;
  for (const file of files) {
    if (file.path.startsWith('__assets/')) continue;
    folder.file(file.path, file.content);
  }
  if (!files.some((f) => f.path.toLowerCase() === 'readme.md')) {
    folder.file('README.md', buildReadme(title, files));
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${root}.zip`);
}

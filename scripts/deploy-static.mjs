import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appPath, cli, exists, isMain, parseArgs, readJson, runPnpm, safePath } from './lib/common.mjs';
import { auditProject } from './audit-perf.mjs';
import { auditSingleRelease } from './audit-release.mjs';

/**
 * 为指定目标生成本地静态产物并执行性能 + 商业合规双重硬门禁审计；不会自动上传远端。
 * VITE_PLATFORM 仅用于公开的目标标记，不能承载任何密钥。
 * VITE_ADS_ENABLED 由项目根目录 game.meta.json 的 adsEnabled 编译期注入（未声明时默认 'true'）。
 */
export async function deployStatic({ app, platform = 'rosgames' }) {
  if (!['mock', 'web', 'rosgames', 'cloudarcade', 'gd', 'gm', 'poki'].includes(platform)) throw new Error(`Unsupported platform: ${platform}`);
  const project = await appPath(app);
  await safePath(project, 'dist');
  const metaPath = path.join(project, 'game.meta.json');
  let adsEnabled = true;
  if (await exists(metaPath)) {
    const meta = await readJson(metaPath);
    if (typeof meta?.adsEnabled === 'boolean') adsEnabled = meta.adsEnabled;
  }
  // Vite emptyOutDir 仅清理当前项目输出；直接用 Node 执行包管理器，不调用 Shell。
  await runPnpm(['--dir', project, 'run', 'build'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      VITE_PLATFORM: platform,
      VITE_ADS_ENABLED: adsEnabled ? 'true' : 'false',
    },
  });
  const portalReady = platform === 'rosgames' || platform === 'cloudarcade';
  const release = {
    app,
    platform,
    adsEnabled,
    builtAt: new Date().toISOString(),
    adapter: portalReady ? 'portal-cloudarcade' : 'mock',
    sdkIntegrated: portalReady,
    entry: './index.html',
  };
  await writeFile(path.join(project, 'dist', 'release.json'), `${JSON.stringify(release, null, 2)}\n`);
  await auditProject({ app });
  if (platform !== 'mock') {
    const compliance = await auditSingleRelease(project);
    if (!compliance.passed) {
      throw new Error(`Release compliance audit failed for ${app}:\n- ${compliance.violations.join('\n- ')}`);
    }
  }
  console.log(`Static output ready: apps/${app}/dist (target=${platform}, adapter=${release.adapter}; passed perf + commercial compliance gates)`);
  return release;
}

if (isMain(import.meta.url)) await cli(() => deployStatic(parseArgs(process.argv.slice(2), ['app', 'platform'])));

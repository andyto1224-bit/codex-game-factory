import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { ROOT, assertSlug, cli, exists, isMain, parseArgs, projectPath, readJson, safePath, walk } from './lib/common.mjs';
import { parseWebpHeader } from './verify-assets.mjs';

/** rosgames.com 官方严格锁定的 26 个分类白名单（严禁创造任何新分类）。 */
const ALLOWED_CATEGORIES = new Set([
  '.IO', 'Adventure', 'Agility', 'Art', 'Basketball', 'Battle',
  'Boardgames', 'Bubble Shooter', 'Cards', 'Care', 'Casual', 'Cooking',
  'Dress-up', 'Educational', 'Football', 'Jigsaw', 'Mahjong & Connect', 'Match-3',
  'Merge', 'Puzzle', 'Quiz', 'Racing & Driving', 'Shooter', 'Simulation',
  'Sports', 'Strategy',
]);

const MAX_SINGLE_AUDIO_BYTES = 2.5 * 1024 * 1024;

/** 全球重度维权游戏注册商标黑名单（命中任意一项即阻断入库与发布，防 DMCA 投诉及 AdSense 连坐冻结）。 */
const TRADEMARK_RULES = [
  { label: 'Tetris (The Tetris Company 注册商标)', pattern: /\btetris\b|tetris-|テトリス|тетрис|俄罗斯方块/i },
  { label: 'Super Mario / Nintendo', pattern: /\b(?:super\s+mario|mario\s+bros|nintendo)\b/i },
  { label: 'Pokemon / Pikachu', pattern: /\b(?:pokemon|pokémon|pikachu)\b|宝可梦|皮卡丘/i },
  { label: 'Minecraft', pattern: /\bminecraft\b|我的世界/i },
  { label: 'Disney / Marvel', pattern: /\b(?:disney|marvel|spider-?man|avengers)\b/i },
  { label: 'Sonic the Hedgehog', pattern: /\bsonic\s+the\s+hedgehog\b/i },
  { label: 'Pac-Man', pattern: /\bpac-?man\b|吃豆人/i },
  { label: 'Wordle (NYT 注册商标)', pattern: /\bwordle\b/i },
  { label: 'Flappy Bird', pattern: /\bflappy\s*bird\b/i },
  { label: 'Candy Crush', pattern: /\bcandy\s*crush\b/i },
  { label: 'Roblox', pattern: /\broblox\b/i },
  { label: 'Angry Birds', pattern: /\bangry\s*birds\b|愤怒的小鸟/i },
  { label: 'Plants vs. Zombies', pattern: /\bplants\s*vs\.?\s*zombies\b|植物大战僵尸/i },
  { label: 'Grand Theft Auto / GTA', pattern: /\b(?:grand\s+theft\s+auto|gta\s*[3456v])\b/i },
  { label: 'UNO (Mattel 注册商标)', pattern: /\buno\s+(?:cards?|game|online)\b/i },
];

/** 规避 COPPA 整站误判儿童定向的高危标题定位词。 */
const COPPA_RISK_PATTERN = /\b(?:for\s+toddlers|for\s+kids\s+under|baby\s+games|preschool\s+kids)\b/i;

/** 严禁在游戏包内部硬编码的外部广告网络脚本或发布商 ID。 */
const FORBIDDEN_EMBEDDED_AD_PATTERN = /\b(?:adsbygoogle|googlesyndication\.com|imasdk\.googleapis\.com|doubleclick\.net|googletag\.cmd)\b|ca-pub-\d{6,}/i;

/** 开启广告模式下严禁残留的白盒占位模拟文案（防 Google AdSense 判定未完工页面拒审）。 */
const MOCK_AD_PLACEHOLDER_PATTERN = /模拟激励视频|模拟广告|mock\s+rewarded\s+ad/i;

/** 关闭广告模式 (adsEnabled === false) 下严禁残留的看广告领奖 UI 动作属性。 */
const DISABLED_AD_UI_ACTION_PATTERN = /data-action\s*=\s*["'](?:revive-ad|watch-shop-ad|watch-ad|double-ad|ad-revive|reward-ad|rescue-ad|free-coins-ad|double-victory-coins|shop-free-coins|shop-free-gems|double-gems|revive-watch|ad-shells|free-shop-coins|workshop-free-coins|double-settlement)["']|🎬/i;

/** Canvas / UI 精灵广告角标贴图路径（如 icon_video_clapper.webp、btn_shop_video_ad.webp），必须与 DOM 按钮一样受 ADS_ENABLED 开关保护。 */
const CANVAS_AD_SPRITE_PATTERN = /(?:^|\/)(?:icon_video(?:_clapper|_ad)?|icon_clapper_ad|icon_rescue_clapperboard|btn_(?:shop_)?video_ad|video_clapper|film_ad_icon)\.(?:webp|png|svg)$/i;

/** 已知开源可商用且允许 Web 嵌入的标准字体白名单（OFL-1.1 / CC0）。 */
const KNOWN_OPEN_COMMERCIAL_FONTS = /^(?:fredoka|nunito|quicksand|baloo|rubik|outfit|inter|poppins|noto-sans|kenney)/i;

function tokenizeWords(text) {
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5\s]/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length >= 3),
  );
}

function jaccardSimilarity(leftText, rightText) {
  const left = tokenizeWords(leftText);
  const right = tokenizeWords(rightText);
  if (left.size === 0 && right.size === 0) return 1;
  let intersection = 0;
  for (const word of left) {
    if (right.has(word)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function countWords(text) {
  const trimmed = String(text).trim();
  if (!trimmed) return 0;
  const latinWords = trimmed.split(/\s+/).filter(Boolean).length;
  const cjkChars = (trimmed.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  return latinWords + Math.floor(cjkChars / 2);
}

function checkTrademarks(text, location, violations) {
  for (const rule of TRADEMARK_RULES) {
    const match = String(text).match(rule.pattern);
    if (match) {
      violations.push(`${location} 命中高危注册商标黑名单 [${rule.label}]: "${match[0]}"`);
    }
  }
}

function exprMentionsAdsEnabled(node) {
  if (!node) return false;
  if (ts.isIdentifier(node) && node.text === 'ADS_ENABLED') return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && exprMentionsAdsEnabled(child)) found = true;
  });
  return found;
}

/**
 * 检查节点是否处于 ADS_ENABLED 编译期开关保护之下：
 * 1) 父级三元表达式 `ADS_ENABLED ? ... : ...` 或短路逻辑 `ADS_ENABLED && ...`
 * 2) 父级 `if (ADS_ENABLED) { ... }`
 * 3) 所在函数块在目标节点之前存在 `if (!ADS_ENABLED) return ...;` 提前返回守卫
 */
function isNodeGuardedByAdsEnabled(targetNode) {
  let current = targetNode;
  while (current && current.parent) {
    const parent = current.parent;
    if (ts.isConditionalExpression(parent) && parent.condition !== current && exprMentionsAdsEnabled(parent.condition)) {
      return true;
    }
    if (
      ts.isBinaryExpression(parent)
      && (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        || parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)
      && parent.left !== current
      && exprMentionsAdsEnabled(parent.left)
    ) {
      return true;
    }
    if (ts.isIfStatement(parent) && parent.expression !== current && exprMentionsAdsEnabled(parent.expression)) {
      return true;
    }
    if (ts.isBlock(parent)) {
      for (const stmt of parent.statements) {
        if (stmt.pos >= current.pos) break;
        if (ts.isIfStatement(stmt) && exprMentionsAdsEnabled(stmt.expression)) {
          const thenBranch = stmt.thenStatement;
          const exitsEarly = ts.isReturnStatement(thenBranch)
            || ts.isBreakStatement(thenBranch)
            || ts.isContinueStatement(thenBranch)
            || (ts.isBlock(thenBranch)
              && thenBranch.statements.some(
                (s) => ts.isReturnStatement(s) || ts.isBreakStatement(s) || ts.isContinueStatement(s),
              ));
          if (exitsEarly) return true;
        }
      }
    }
    current = parent;
  }
  return false;
}

/** 仅扫描 TS/JS AST 中的字符串字面量、模板文本与广告方法调用（自动忽略代码注释）。 */
function scanSourceStringsForCompliance(filePath, relName, content, adsEnabled, enforceSourceAdGuard, violations) {
  if (FORBIDDEN_EMBEDDED_AD_PATTERN.test(content)) {
    violations.push(`${relName} 严禁在游戏代码内硬编码外部广告 SDK 或 ca-pub 账号`);
  }
  const kind = /\.tsx$/i.test(filePath)
    ? ts.ScriptKind.TSX
    : /\.jsx$/i.test(filePath)
      ? ts.ScriptKind.JSX
      : /\.[cm]?js$/i.test(filePath)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  const tree = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, kind);
  const checkStringChunk = (text, line, astNode) => {
    checkTrademarks(text, `${relName}:${line}`, violations);
    if (MOCK_AD_PLACEHOLDER_PATTERN.test(text)) {
      violations.push(`${relName}:${line} 残留模拟广告白盒占位文案: "${text.trim().slice(0, 60)}"`);
    }
    if (DISABLED_AD_UI_ACTION_PATTERN.test(text) || CANVAS_AD_SPRITE_PATTERN.test(text.trim())) {
      const guarded = isNodeGuardedByAdsEnabled(astNode);
      if (adsEnabled === false && !guarded) {
        violations.push(`${relName}:${line} adsEnabled=false 无广告模式下仍渲染了未受 ADS_ENABLED 保护的看广告按钮或视频角标贴图`);
      } else if (enforceSourceAdGuard && !guarded) {
        violations.push(`${relName}:${line} 看广告按钮或视频角标贴图必须受 ADS_ENABLED 编译期开关保护`);
      }
    }
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const propName = node.expression.name.text;
      if (propName === 'showRewardedAd' || propName === 'showInterstitial') {
        const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
        const guarded = isNodeGuardedByAdsEnabled(node);
        if (adsEnabled === false && !guarded) {
          violations.push(`${relName}:${line} adsEnabled=false 无广告模式下未关闭或未用 ADS_ENABLED 保护 ${propName}() 调用`);
        } else if (enforceSourceAdGuard && !guarded) {
          violations.push(`${relName}:${line} ${propName}() 调用必须受 ADS_ENABLED 编译期开关保护 (见 docs/COMPLIANCE_DEV_STANDARD.md §2)`);
        }
      }
    }
    if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      checkStringChunk(node.text, line, node);
    } else if (ts.isTemplateExpression(node)) {
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      checkStringChunk(node.head.text, line, node);
      for (const span of node.templateSpans) {
        checkStringChunk(span.literal.text, line, span);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}

async function verifyWebpThumbnail(project, relThumbPath, expectedW, expectedH, label, violations) {
  if (typeof relThumbPath !== 'string' || !relThumbPath.endsWith('.webp') || relThumbPath.startsWith('/')) {
    violations.push(`game.meta.json thumbnails.${label} 必须为相对路径 .webp 文件`);
    return;
  }
  let fullPath;
  try {
    fullPath = await safePath(project, relThumbPath);
  } catch {
    violations.push(`game.meta.json thumbnails.${label} 路径非法: ${relThumbPath}`);
    return;
  }
  if (!await exists(fullPath)) {
    violations.push(`缺少门户缩略图文件: ${relThumbPath} (期望 ${expectedW}×${expectedH})`);
    return;
  }
  const header = parseWebpHeader(await readFile(fullPath));
  if (!header) {
    violations.push(`${relThumbPath} 不是合法的 WebP 图像文件`);
    return;
  }
  if (header.width !== expectedW || header.height !== expectedH) {
    violations.push(`${relThumbPath} 缩略图像素尺寸不符: 实际 ${header.width}×${header.height}, 期望 ${expectedW}×${expectedH}`);
  }
}

function parseJpegDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 1 >= buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        return { width, height };
      }
      break;
    }
    offset += segLen;
  }
  return null;
}

async function verifyJpegScreen(project, relJpgPath, expectedW, expectedH, violations) {
  let fullPath;
  try {
    fullPath = await safePath(project, relJpgPath);
  } catch {
    violations.push(`实机宣传图路径非法: ${relJpgPath}`);
    return;
  }
  if (!await exists(fullPath)) {
    violations.push(`缺少门户详情页实机宣传图: ${relJpgPath} (期望 ${expectedW}×${expectedH} JPEG)`);
    return;
  }
  const dims = parseJpegDimensions(await readFile(fullPath));
  if (!dims) {
    violations.push(`${relJpgPath} 不是合法的 JPEG 图像文件`);
    return;
  }
  if (dims.width !== expectedW || dims.height !== expectedH) {
    violations.push(`${relJpgPath} 实机宣传图像素尺寸不符: 实际 ${dims.width}×${dims.height}, 期望 ${expectedW}×${expectedH}`);
  }
}

/**
 * 对单个游戏项目执行上线前商业合规、商标防雷、零内置广告、缩略图尺寸与多站 SEO 文案完备度强检。
 */
export async function auditSingleRelease(project, options = {}) {
  const expectedSlug = path.basename(project);
  const violations = [];
  const requireThumbnails = options.requireThumbnails !== false;
  let adsEnabled;

  // 1. 校验 game.meta.json
  const metaPath = path.join(project, 'game.meta.json');
  if (!await exists(metaPath)) {
    violations.push('缺少 game.meta.json 上架元数据文件');
  } else {
    let meta;
    try {
      meta = await readJson(metaPath);
    } catch (err) {
      violations.push(`game.meta.json JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (meta && typeof meta === 'object') {
      if (meta.slug !== expectedSlug) {
        violations.push(`game.meta.json slug ("${meta.slug}") 必须与目录名 "${expectedSlug}" 一致`);
      }
      if (typeof meta.adsEnabled !== 'boolean') {
        violations.push('game.meta.json 必须显式声明布尔值 adsEnabled (true=开启谷歌规范广告, false=彻底关闭游戏内看广告领奖代码)');
      } else {
        adsEnabled = meta.adsEnabled;
      }
      if (typeof meta.title !== 'string' || meta.title.trim().length < 3 || meta.title.trim().length > 80) {
        violations.push('game.meta.json title 长度须在 3~80 字符之间');
      } else if (COPPA_RISK_PATTERN.test(meta.title)) {
        violations.push(`game.meta.json title 含 COPPA 儿童定向高危词: "${meta.title}"`);
      }
      if (!ALLOWED_CATEGORIES.has(meta.category)) {
        violations.push(`game.meta.json category ("${meta.category}") 不在标准分类列表中: ${[...ALLOWED_CATEGORIES].join(', ')}`);
      }
      if (!Array.isArray(meta.tags) || meta.tags.length < 3 || meta.tags.length > 12) {
        violations.push('game.meta.json tags 须包含 3~12 个标签');
      }
      if (typeof meta.width !== 'number' || typeof meta.height !== 'number' || meta.width <= 0 || meta.height <= 0) {
        violations.push('game.meta.json width/height 须为有效正整数');
      }

      if (requireThumbnails) {
        await verifyWebpThumbnail(project, meta.thumbnails?.landscape_4x3, 512, 384, 'landscape_4x3', violations);
        await verifyWebpThumbnail(project, meta.thumbnails?.square_1x1, 512, 512, 'square_1x1', violations);
        await verifyJpegScreen(project, 'promo/screen-1.jpg', 1280, 720, violations);
        await verifyJpegScreen(project, 'promo/screen-2.jpg', 1280, 720, violations);
      }

      // 校验 3 套差异化 SEO 简介
      const variants = meta.seoVariants;
      if (!Array.isArray(variants) || variants.length < 3) {
        violations.push('game.meta.json seoVariants 必须提供至少 3 套差异化 SEO 简介');
      } else {
        for (let i = 0; i < variants.length; i += 1) {
          const text = variants[i];
          if (typeof text !== 'string' || text.trim().length < 80 || text.trim().length > 360) {
            violations.push(`game.meta.json seoVariants[${i}] 长度须在 80~360 字符之间`);
          }
        }
        for (let i = 0; i < variants.length; i += 1) {
          for (let j = i + 1; j < variants.length; j += 1) {
            if (typeof variants[i] === 'string' && typeof variants[j] === 'string') {
              const sim = jaccardSimilarity(variants[i], variants[j]);
              if (sim >= 0.72) {
                violations.push(`game.meta.json seoVariants[${i}] 与 seoVariants[${j}] 措辞高度雷同 (相似度 ${(sim * 100).toFixed(0)}% >= 72%)`);
              }
            }
          }
        }
      }

      // 校验防 AdSense Low Value Content 详情页原创长文
      const article = meta.portalArticle;
      if (!article || typeof article !== 'object') {
        violations.push('game.meta.json 缺少 portalArticle 原创详情页攻略结构');
      } else {
        if (typeof article.overview !== 'string' || article.overview.trim().length < 160) {
          violations.push('game.meta.json portalArticle.overview 长度不足 160 字符');
        }
        if (typeof article.controls !== 'string' || article.controls.trim().length < 110) {
          violations.push('game.meta.json portalArticle.controls 长度不足 110 字符');
        }
        if (!Array.isArray(article.tips) || article.tips.length < 3 || article.tips.some((t) => typeof t !== 'string' || t.trim().length < 35)) {
          violations.push('game.meta.json portalArticle.tips 须至少包含 3 条不少于 35 字符的实用技巧');
        }
        if (
          !Array.isArray(article.faq)
          || article.faq.length < 3
          || article.faq.some((item) => !item || typeof item.question !== 'string' || item.question.trim().length < 12 || typeof item.answer !== 'string' || item.answer.trim().length < 45)
        ) {
          violations.push('game.meta.json portalArticle.faq 须至少包含 3 组完整问答 (answer >= 45 字符)');
        }
        if (typeof article.summary !== 'string' || article.summary.trim().length < 35) {
          violations.push('game.meta.json portalArticle.summary (英文顶部导读摘要) 长度不足 35 字符');
        }
        if (typeof article.description !== 'string' || article.description.trim().length < 160) {
          violations.push('game.meta.json portalArticle.description (英文双段式游戏简介) 长度不足 160 字符');
        }
        if (typeof article.help !== 'string' || article.help.trim().length < 50) {
          violations.push('game.meta.json portalArticle.help (英文游戏帮助) 长度不足 50 字符');
        }
        if (typeof article.compatibility !== 'string' || article.compatibility.trim().length < 25) {
          violations.push('game.meta.json portalArticle.compatibility (英文支持设备说明) 长度不足 25 字符');
        }
        const combinedText = [
          article.overview ?? '',
          article.controls ?? '',
          ...(Array.isArray(article.tips) ? article.tips : []),
          ...(Array.isArray(article.faq) ? article.faq.map((f) => `${f?.question ?? ''} ${f?.answer ?? ''}`) : []),
        ].join(' ');
        const totalWords = countWords(combinedText);
        if (totalWords < 220) {
          violations.push(`game.meta.json portalArticle 总词数不足 (${totalWords} < 220)，存在 Google AdSense Low Value Content 风险`);
        }
      }

      // 校验 5 大非英语语种 (zh / tw / ja / es / ru) 的八大详情页模块完备度（与 PHP game_content_indexability_report 阈值 1:1 对齐）
      const REQUIRED_LOCALES = [
        { code: 'zh', minSummary: 24 },
        { code: 'tw', minSummary: 24 },
        { code: 'ja', minSummary: 24 },
        { code: 'es', minSummary: 35 },
        { code: 'ru', minSummary: 35 },
      ];
      if (!meta.locales || typeof meta.locales !== 'object') {
        violations.push('game.meta.json 缺少 locales 六语种本地化详情结构');
      } else {
        for (const { code, minSummary } of REQUIRED_LOCALES) {
          const loc = meta.locales[code];
          if (!loc || typeof loc !== 'object') {
            violations.push(`game.meta.json locales.${code} 缺失（须完整覆盖 zh/tw/ja/es/ru）`);
            continue;
          }
          if (typeof loc.title !== 'string' || loc.title.trim().length < 2) {
            violations.push(`game.meta.json locales.${code}.title 缺失或过短`);
          }
          if (typeof loc.shortDescription !== 'string' || loc.shortDescription.trim().length < minSummary) {
            violations.push(`game.meta.json locales.${code}.shortDescription 长度不足 ${minSummary} 字符`);
          }
          if (typeof loc.description !== 'string' || loc.description.trim().length < 60) {
            violations.push(`game.meta.json locales.${code}.description (游戏简介) 长度不足 60 字符`);
          }
          if (typeof loc.instructions !== 'string' || loc.instructions.trim().length < 25) {
            violations.push(`game.meta.json locales.${code}.instructions (操作说明) 长度不足 25 字符`);
          }
          if (!Array.isArray(loc.tips) || loc.tips.length < 2 || loc.tips.length > 4 || loc.tips.some((t) => typeof t !== 'string' || t.trim().length < 12)) {
            violations.push(`game.meta.json locales.${code}.tips (玩法技巧) 须包含 2~4 条有效技巧`);
          }
          if (typeof loc.help !== 'string' || loc.help.trim().length < 50) {
            violations.push(`game.meta.json locales.${code}.help (游戏帮助) 长度不足 50 字符（门户 SEO 收录硬门槛）`);
          }
          if (typeof loc.compatibility !== 'string' || loc.compatibility.trim().length < 20) {
            violations.push(`game.meta.json locales.${code}.compatibility (支持的设备) 长度不足 20 字符`);
          }
        }
      }

      // 对整个 game.meta.json 文本扫商标与 COPPA
      checkTrademarks(JSON.stringify(meta), 'game.meta.json', violations);
    }
  }

  // 2. 扫描 slug 与 index.html
  checkTrademarks(expectedSlug, 'project slug', violations);
  const indexHtmlPath = path.join(project, 'index.html');
  if (await exists(indexHtmlPath)) {
    const html = await readFile(indexHtmlPath, 'utf8');
    checkTrademarks(html, 'index.html', violations);
    if (FORBIDDEN_EMBEDDED_AD_PATTERN.test(html)) {
      violations.push('index.html 严禁内置外部广告脚本或 ca-pub 账号');
    }
  }

  // 3. 扫描 src/ 源码中的用户可见字符串与广告脚本
  const srcDir = path.join(project, 'src');
  if (await exists(srcDir)) {
    const enforceSourceAdGuard = options.enforceSourceAdGuard === true
      || await exists(path.join(srcDir, 'config', 'ads.ts'));
    const srcFiles = (await walk(srcDir)).filter((f) => /\.[cm]?[jt]sx?$/i.test(f));
    for (const file of srcFiles) {
      const relName = path.relative(project, file).split(path.sep).join('/');
      if (relName.includes('__tests__/') || /\.test\.[jt]sx?$/i.test(relName)) continue;
      const content = await readFile(file, 'utf8');
      scanSourceStringsForCompliance(file, relName, content, adsEnabled, enforceSourceAdGuard, violations);
    }
  }

  // 4. 扫描 dist/ 已构建产物（若存在）确保无广告硬编码、无调试桥残留，且 adsEnabled=false 时已 Tree-shake 剔除看广告 UI 与调用
  const distDir = path.join(project, 'dist');
  if (await exists(distDir)) {
    const distFiles = (await walk(distDir, [])).filter((f) => /\.(?:html|[cm]?js)$/i.test(f));
    for (const file of distFiles) {
      const relName = path.relative(project, file).split(path.sep).join('/');
      const content = await readFile(file, 'utf8');
      if (FORBIDDEN_EMBEDDED_AD_PATTERN.test(content)) {
        violations.push(`${relName} 构建产物中检测到硬编码广告 SDK 或 ca-pub 账号`);
      }
      if (/\.[cm]?js$/i.test(file) && content.includes('__GAME_TEST__')) {
        violations.push(`${relName} 构建产物未剥离 __GAME_TEST__ 调试桥`);
      }
      if (adsEnabled === false) {
        if (DISABLED_AD_UI_ACTION_PATTERN.test(content)) {
          violations.push(`${relName} adsEnabled=false 构建产物中仍残留看广告领奖按钮属性（未通过 VITE_ADS_ENABLED=false 剔除）`);
        }
        if (/\.[cm]?js$/i.test(file) && /(?<!\bsuper)\.(?:showRewardedAd|showInterstitial)\s*\(/.test(content)) {
          violations.push(`${relName} adsEnabled=false 构建产物中仍残留 .showRewardedAd() / .showInterstitial() 业务调用点`);
        }
      }
    }
  }

  // 5. 扫描 public/ 与 src/ 中的单音频阻塞体积上限 + 网页嵌入字体商用授权检查
  const publicDir = path.join(project, 'public');
  const fontCandidates = [];
  if (await exists(publicDir)) {
    const pubFiles = await walk(publicDir, []);
    for (const file of pubFiles) {
      if (/\.(?:mp3|ogg|wav)$/i.test(file)) {
        const { size } = await stat(file);
        if (size > MAX_SINGLE_AUDIO_BYTES) {
          const relName = path.relative(project, file).split(path.sep).join('/');
          violations.push(`${relName} 单个音频体积过大 (${(size / 1048576).toFixed(2)} MiB > 2.50 MiB)，会拖慢首屏秒开率`);
        }
      } else if (/\.(?:ttf|otf|woff|woff2)$/i.test(file)) {
        fontCandidates.push(file);
      }
    }
  }
  if (await exists(srcDir)) {
    const srcFonts = (await walk(srcDir, [])).filter((f) => /\.(?:ttf|otf|woff|woff2)$/i.test(f));
    fontCandidates.push(...srcFonts);
  }
  if (fontCandidates.length > 0) {
    let artSpecText = '';
    const artSpecPath = path.join(project, '_artifacts', '02_ART_UI_SPEC.md');
    if (await exists(artSpecPath)) {
      artSpecText = await readFile(artSpecPath, 'utf8');
    }
    const artSpecHasLicense = /\b(?:OFL|SIL\s+Open\s+Font|Apache-2\.0|CC0|MIT\s+License|商用授权|开源字体)\b/i.test(artSpecText);
    for (const fontFile of fontCandidates) {
      const base = path.basename(fontFile);
      if (KNOWN_OPEN_COMMERCIAL_FONTS.test(base)) continue;
      const fontDir = path.dirname(fontFile);
      const hasSiblingLicense = (await exists(path.join(fontDir, 'OFL.txt')))
        || (await exists(path.join(fontDir, 'LICENSE')))
        || (await exists(path.join(fontDir, 'LICENSE.txt')));
      if (!hasSiblingLicense && !artSpecHasLicense) {
        const relName = path.relative(project, fontFile).split(path.sep).join('/');
        violations.push(`${relName} 第三方嵌入字体缺少商用许可证说明（请在字体同目录放置 OFL.txt / LICENSE，或在 _artifacts/02_ART_UI_SPEC.md 登记字体许可证）`);
      }
    }
  }

  return { slug: expectedSlug, passed: violations.length === 0, violations };
}

export async function auditRelease(args) {
  if (args.all === 'true' || typeof args.apps === 'string') {
    const appsRoot = path.join(ROOT, 'apps');
    let entries;
    if (typeof args.apps === 'string' && args.apps.trim()) {
      entries = args.apps.split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      entries = (await readdir(appsRoot, { withFileTypes: true }))
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort();
    }
    const results = [];
    for (const slug of entries) {
      assertSlug(slug);
      const project = await safePath(ROOT, path.join('apps', slug));
      results.push(await auditSingleRelease(project));
    }
    const failed = results.filter((r) => !r.passed);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.length, results }, null, 2));
    if (failed.length > 0) {
      throw new Error(`Release compliance audit failed for ${failed.length}/${results.length} games`);
    }
    return results;
  }

  const project = await projectPath(args);
  const isTemplate = Boolean(args.project && args.project.startsWith('templates'));
  const result = await auditSingleRelease(project, { requireThumbnails: !isTemplate });
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) {
    throw new Error(`Release compliance audit failed (${result.violations.length} violations)`);
  }
  return result;
}

function normalizeAuditArgv(rawArgv) {
  const out = [];
  for (let i = 0; i < rawArgv.length; i += 1) {
    const cur = rawArgv[i];
    out.push(cur);
    if (cur === '--all' && (!rawArgv[i + 1] || rawArgv[i + 1].startsWith('--'))) {
      out.push('true');
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  await cli(() => auditRelease(parseArgs(normalizeAuditArgv(process.argv.slice(2)), ['app', 'project', 'all', 'apps'])));
}

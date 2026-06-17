#!/usr/bin/env node
// 同步扣子官方文档 (docs.coze.cn) 到本地，按站点目录结构镜像为 Markdown。
//
// 原理（逆向自 docs.coze.cn 前端 bundle）：
//   1. 目录树： POST /api/open/playground/doc  (arcosite 签名代理)
//        header  x-arcosite-action: GetBusStructureById
//                x-arcosite-content: md5(body)
//                authorization: "Arcosite *:" + base64(hmacSha1(stringToSign, "*"))
//        body    {app_id, business_id, req_source:"site"}
//      ak/sk 客户端固定为 "*"，真正的密钥由服务端代理补全。
//   2. 正文：   GET /api/open/docs/{business_id}/{_id}   →  纯 Markdown
//        （即文档页右上角“打开 markdown”按钮指向的地址）
//
// 用法：
//   node sync.mjs [--space cozespace] [--out <dir>] [--business-id <id>] [--concurrency 5]
//   默认 space=cozespace，out=./coze-docs（当前目录下的子目录）。

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const APP_ID = '1703320331156';
const HOST = 'https://docs.coze.cn';
const PROXY = `${HOST}/api/open/playground/doc`;

// path(URL 段) -> business_id，逆向自前端 bundle。--business-id 可覆盖。
const SPACE_MAP = {
  cozespace: '67f7b559b22637056767b378',
  guides: '65869b19fbcd1403077de2c6',
  dev_how_to_guides: '67d55b03c9c50f052606f221',
  developer_guides: '6603d16537647002e34587d4',
  tutorial: '6784e4f7bab98903630b52f1',
  cozeloop: '67ca6280bee9e705083b287b',
  customers: '67e5047dcbd1990508f4bac8',
  coze_pro: '6683e3330fa9f40304a3827e',
};

function parseArgs(argv) {
  // 默认输出到 ./coze-docs 子目录，避免把文档散落到当前目录根下。
  const a = { space: 'cozespace', out: path.resolve(process.cwd(), 'coze-docs'), concurrency: 5, businessId: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--space') a.space = argv[++i];
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--business-id') a.businessId = argv[++i];
    else if (k === '--concurrency') a.concurrency = parseInt(argv[++i], 10);
    else throw new Error(`未知参数: ${k}`);
  }
  return a;
}

async function arcosite(action, params) {
  const body = JSON.stringify({ ...params, req_source: 'site' });
  const content = crypto.createHash('md5').update(body).digest('hex');
  const sts = `POST\n/api/arcosite\nx-arcosite-action:${action}\nx-arcosite-content:${content}`;
  const sig = crypto.createHmac('sha1', '*').update(sts).digest('base64');
  const res = await fetch(PROXY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-arcosite-action': action,
      'x-arcosite-content': content,
      authorization: `Arcosite *:${sig}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`${action} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  if (!json.Result) throw new Error(`${action} 无 Result: ${JSON.stringify(json).slice(0, 200)}`);
  return json.Result;
}

async function fetchMarkdown(businessId, id) {
  const url = `${HOST}/api/open/docs/${businessId}/${id}`;
  const res = await fetch(url, { headers: { Accept: 'text/plain, text/markdown, */*', 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`markdown HTTP ${res.status} (${url})`);
  return await res.text();
}

// 文件/目录名清洗：去掉非法字符，折叠空白。
function sanitize(title) {
  return title
    .replace(/[\/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
}

const pad = (n) => String(n).padStart(2, '0');

// 把树展开成待写入的文件清单 + 需要创建的目录清单。
function plan(nodes, space, parentRel = '') {
  const files = [];
  const dirs = [];
  nodes.forEach((node, i) => {
    const prefix = pad(i + 1);
    const name = `${prefix}-${sanitize(node.title)}`;
    if (node.is_dir) {
      const rel = path.join(parentRel, name);
      dirs.push(rel);
      const child = plan(node.subs || [], space, rel);
      files.push(...child.files);
      dirs.push(...child.dirs);
    } else {
      files.push({
        rel: path.join(parentRel, `${name}.md`),
        businessId: node.business_id,
        id: node._id,
        title: node.title,
        url: `${HOST}/${space}/${node.path}`,
      });
    }
  });
  return { files, dirs };
}

// 在首个 H1 之后插入“来源”行，匹配既有文档约定。
function withSource(md, url) {
  const text = (md || '').replace(/\r\n/g, '\n').trimEnd();
  const lines = text.split('\n');
  if (lines[0]?.startsWith('# ')) {
    return `${lines[0]}\n\n> 来源：${url}\n\n${lines.slice(1).join('\n').replace(/^\n+/, '')}\n`;
  }
  return `> 来源：${url}\n\n${text}\n`;
}

async function pool(items, size, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const businessId = args.businessId || SPACE_MAP[args.space];
  if (!businessId) throw new Error(`未知 space "${args.space}"，请用 --business-id 指定，或从 ${Object.keys(SPACE_MAP).join(', ')} 中选择`);

  console.log(`[1/4] 拉取目录树  space=${args.space}  business_id=${businessId}`);
  const result = await arcosite('GetBusStructureById', { app_id: APP_ID, business_id: businessId });
  const nodes = Array.isArray(result) ? result : Object.values(result);
  const { files, dirs } = plan(nodes, args.space);
  console.log(`      ${files.length} 篇文档 / ${dirs.length} 个目录`);

  // 清理上一次同步产物（manifest 记录），实现“每次以新的为准”。
  const manifestPath = path.join(args.out, '.coze-sync-manifest.json');
  const newSet = new Set([...dirs, ...files.map((f) => f.rel)]);
  let prev = null;
  try { prev = JSON.parse(await fs.readFile(manifestPath, 'utf8')); } catch {}
  if (prev?.paths) {
    const stale = prev.paths.filter((p) => !newSet.has(p));
    // 先删文件再删目录（长路径在前），避免删非空目录。
    for (const p of stale.sort((a, b) => b.length - a.length)) {
      await fs.rm(path.join(args.out, p), { recursive: true, force: true }).catch(() => {});
    }
    if (stale.length) console.log(`[2/4] 清理旧产物 ${stale.length} 项`);
  } else {
    console.log('[2/4] 无历史 manifest，跳过清理');
  }

  console.log('[3/4] 创建目录');
  for (const d of dirs) await fs.mkdir(path.join(args.out, d), { recursive: true });

  console.log(`[4/4] 下载正文 (并发 ${args.concurrency})`);
  let done = 0;
  await pool(files, args.concurrency, async (f) => {
    const md = await fetchMarkdown(f.businessId, f.id);
    const abs = path.join(args.out, f.rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, withSource(md, f.url));
    done++;
    console.log(`      (${done}/${files.length}) ${f.rel}`);
  });

  await fs.writeFile(
    manifestPath,
    JSON.stringify({ space: args.space, businessId, syncedAt: new Date().toISOString(), paths: [...newSet] }, null, 2),
  );
  console.log(`\n✅ 完成：${files.length} 篇文档 → ${args.out}`);
}

main().catch((e) => {
  console.error('❌ 同步失败:', e.message);
  process.exit(1);
});

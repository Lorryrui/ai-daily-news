#!/usr/bin/env node
/**
 * 定时任务的幂等保护。
 *
 * GitHub 的 schedule 在高负载时会延迟数小时甚至直接丢弃，所以 workflow 在
 * 北京时间 06:00~09:00 之间排了多条 cron 兜底。为了不重复抓取、重复提交，
 * 第一条跑通的运行把当期写入并发布之后，后续运行在这里快速退出。
 *
 * 判据是「当期数据是否由截稿线之后的运行生成过」，即
 * data/issues/<期号>.json 的 generatedAt >= 北京时间当天 06:00，
 * 且 issue/<期号>.html 已存在（数据写入与页面渲染在同一次运行内完成）。
 *
 * 不能只看 data/issues/<期号>.json 是否存在：前一天晚上的运行就会把已经发布的
 * 内容预写进下一期，文件存在并不代表这一期已经发布。
 *
 * 手动 workflow_dispatch 不受影响：手动触发一定重新构建，保持原有习惯。
 */
import { access, appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chinaDateKey, chinaTime, currentIssueLabel, ISSUE_CUTOFF_HOUR } from './lib/util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/** 只在定时触发时做幂等跳过；手动触发一律执行。 */
const SCHEDULED = (process.env.GITHUB_EVENT_NAME ?? 'schedule') === 'schedule';

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function generatedAtOf(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    return typeof parsed?.generatedAt === 'string' ? parsed.generatedAt : null;
  } catch {
    return null;
  }
}

const now = new Date();
const label = currentIssueLabel(now);
/** 本期截稿时刻：北京时间 label 当天 06:00。 */
const cutoff = Date.parse(
  `${label}T${String(ISSUE_CUTOFF_HOUR).padStart(2, '0')}:00:00+08:00`,
);

const generatedAt = await generatedAtOf(path.join(ROOT, 'data', 'issues', `${label}.json`));
const dataFresh = generatedAt !== null && Date.parse(generatedAt) >= cutoff;
const pageExists = await exists(path.join(ROOT, 'issue', `${label}.html`));
const published = dataFresh && pageExists;

let reason;
if (!SCHEDULED) reason = '手动触发，直接构建';
else if (published) reason = `${label} 期已发布（数据生成于 ${generatedAt}），跳过本次运行`;
else if (!pageExists) reason = `${label} 期页面缺失，开始构建`;
else reason = `${label} 期还没有截稿后的数据，开始构建`;

const run = !SCHEDULED || !published;
console.log(`[${chinaDateKey(now)} ${chinaTime(now)} 北京时间] ${reason}`);

if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `run=${run}\n`, 'utf8');
}

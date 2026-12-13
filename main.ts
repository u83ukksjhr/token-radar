// Token launch radar: read the sealed snapshot, rank launch candidates, write the board, the
// dashboard data, the dashboard and screenshots, then the dossier the judge reads.
//
// Node 22, TypeScript type-stripping, standard library only. No network, no framework.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import type { SnapshotProtocol, ValueBreakdown } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const MAX_SHOT_BYTES = 524_288;
const MAX_DASH_BYTES = 4_194_304;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; set MAKEFUN_INPUT_DIR or pass --input <file|dir>\n`);
  process.exit(2);
}

// ---------------------------------------------------------------- farm plans, from the protocol's facts

function dollars(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function step(action: string, cost: string, time: string): string {
  let text = `${action} Cost: ${cost}. Time: ${time}.`;
  if (text.length > 600) text = `${text.slice(0, 596)}...`;
  if (text.length < 20) text = `${text} Check the protocol's own page before acting.`;
  return text;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function chainList(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'an unnamed chain';
  return p.chains.slice(0, 4).join(', ') + (p.chains.length > 4 ? ` and ${p.chains.length - 4} more` : '');
}

function gasFor(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 9;
  if (c.includes('solana') || c.includes('sui') || c.includes('aptos') || c.includes('near')) return 1;
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('avalanche') || c.includes('bnb') || c.includes('unichain')) return 2;
  return 4;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null || age < 90) return 60;
  if (age < 365) return 45;
  if (age < 730) return 30;
  return 21;
}

interface Action {
  action: string;
  cost: string;
  time: string;
}

function categoryAction(p: SnapshotProtocol, capital: number, chain: string, gas: number): Action {
  const c = (p.category ?? '').toLowerCase();
  const cap = dollars(capital);
  const deployed = `${cap} deployed plus about $${gas} of gas`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return { action: `Supply ${cap} of USDC to ${p.name} on ${chain} as collateral, then borrow no more than 40% against it and keep the debt in the same asset.`, cost: deployed, time: '20 minutes' };
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) {
    return { action: `Provide ${cap} of liquidity to ${p.name}'s deepest pool on ${chain}; use a narrow range only if you can rebalance it weekly.`, cost: `${cap} in the pool plus about $${gas} of gas`, time: '25 minutes' };
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) {
    return { action: `Deposit ${cap} into the largest vault ${p.name} curates on ${chain} and note the vault fee, lock term and withdrawal queue.`, cost: `${cap} deposited plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('rwa') || c.includes('index') || c.includes('basis') || c.includes('anchor btc') || c.includes('decentralized btc')) {
    return { action: `Subscribe to ${p.name}'s yield asset on ${chain} after completing any eligibility or KYC check, and hold the receipt in the farm wallet.`, cost: `${cap} subscribed plus about $${gas} of gas`, time: '30 minutes to 2 days' };
  }
  if (c.includes('restak') || c.includes('staking') || c.includes('staking pool')) {
    return { action: `Stake ${cap} of ${chain}'s native asset through ${p.name} and keep the liquid receipt token in the same wallet instead of selling it.`, cost: `${cap} staked plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('option') || c.includes('synthetic') || c.includes('interest rate')) {
    return { action: `Deposit ${cap} of USDC as margin on ${p.name} and open one small hedge or basis position, keeping leverage under 2x.`, cost: `${cap} margin plus about $${gas} of gas`, time: '20 minutes' };
  }
  if (c.includes('bridge')) {
    return { action: `Bridge ${cap} of USDC through ${p.name} to ${chain} and use the bridged asset in its app at least once.`, cost: `${cap} moved plus about $${gas + 6} of bridge and gas fees`, time: '20 minutes' };
  }
  if (c.includes('chain') || c.includes('payment')) {
    return { action: `Bridge ${cap} onto ${chain} and make three small swaps or payments in ${p.name}'s main app so the wallet has real activity.`, cost: `${cap} moved plus about $${gas + 5} of fees`, time: '30 minutes' };
  }
  if (c.includes('insurance')) {
    return { action: `Buy ${cap} of cover from ${p.name} on ${chain} for a position you actually hold, and keep the policy receipt.`, cost: `${cap} premium plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('stable')) {
    return { action: `Mint or deposit ${cap} of the stable asset through ${p.name} on ${chain} and hold the receipt token.`, cost: `${cap} deployed plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('prediction')) {
    return { action: `Fund ${cap} and place two small opposing positions on ${p.name} so the activity counts without a large directional bet.`, cost: `${cap} at risk plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('privacy')) {
    return { action: `Shield ${cap} into ${p.name} on ${chain}, make one private transfer, and store the note or key offline.`, cost: `${cap} moved plus about $${gas} of gas`, time: '20 minutes' };
  }
  if (c.includes('launchpad')) {
    return { action: `Stake ${cap} or complete one launch on ${p.name} and record any allocation, vesting term or refund path.`, cost: `${cap} committed plus about $${gas} of gas`, time: '30 minutes' };
  }
  if (c.includes('locker')) {
    return { action: `Lock a ${cap} position through ${p.name} on ${chain} for the shortest term offered and keep the lock receipt.`, cost: `${cap} locked plus about $${gas} of gas`, time: '15 minutes' };
  }
  if (c.includes('governance')) {
    return { action: `Deposit ${cap} into ${p.name}'s incentive program on ${chain} and vote in one governance round.`, cost: `${cap} deposited plus about $${gas} of gas`, time: '20 minutes' };
  }
  if (c.includes('card')) {
    return { action: `Deposit ${cap} into ${p.name}'s card or earn program on ${chain} and make one eligible card transaction.`, cost: `${cap} deposited plus about $${gas} of gas`, time: '20 minutes' };
  }
  if (c.includes('otc')) {
    return { action: `Complete the eligibility check and settle one small ${cap} trade through ${p.name}.`, cost: `${cap} settled plus about $${gas} of gas`, time: '30 minutes' };
  }
  if (c.includes('cex')) {
    return { action: `Complete the eligibility checks, deposit ${cap} of USDC to ${p.name}, and make a few spot trades before withdrawing most of it.`, cost: `${cap} deposit plus trading fees`, time: '30 minutes' };
  }
  return { action: `Deposit ${cap} of USDC into ${p.name} on ${chain} and keep the position visible in the app.`, cost: `${cap} deployed plus about $${gas} of gas`, time: '20 minutes' };
}

/** Six to seven costed, timed steps built only from the protocol's own snapshot fields. */
function farmPlan(p: SnapshotProtocol, value: ValueBreakdown): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const cap = dollars(capital);
  const gas = gasFor(chain);
  const hold = holdDaysFor(value.age_days);
  const ageText = value.age_days === null ? 'an unrecorded period' : `${value.age_days} days`;
  const action = categoryAction(p, capital, chain, gas);

  const funding = chain.toLowerCase().includes('ethereum')
    ? step(`Fund a fresh wallet for this position with ${cap} of USDC on Ethereum through a regulated exchange withdrawal, and send a small test transfer first.`, `about $5 withdrawal fee plus $${gas} of gas`, '15 minutes')
    : step(`Bridge ${cap} of USDC to ${chain} and confirm the official ${p.name} app shows the balance; send a small test transfer before the full amount.`, `about $${gas + 6} of bridge and gas fees`, '20 minutes');

  const change = p.change_7d;
  let cadence: string;
  if (change !== null && change >= 25) {
    cadence = step(`TVL is up ${change.toFixed(1)}% over seven days; split the position into two entries 48 hours apart instead of chasing the high.`, `same ${cap}, about $${gas} of extra gas`, '2 days');
  } else if (change !== null && change <= -15) {
    cadence = step(`TVL is down ${Math.abs(change).toFixed(1)}% over seven days; enter with half now and half after three calmer days.`, `same ${cap}, about $${gas} of extra gas`, '3 days');
  } else {
    cadence = step(`Repeat one qualifying action each week for four weeks (deposit, borrow, swap or vote) so activity lands in more than one snapshot.`, `about $${gas} a week in gas`, '10 minutes a week for 4 weeks');
  }

  return [
    step(`Create a fresh wallet used only for ${p.name} and keep its seed phrase offline; do not reuse a wallet that holds other positions.`, 'about $3 one-time activation gas', '10 minutes'),
    funding,
    step(action.action, action.cost, action.time),
    cadence,
    step(`Keep the position open for at least ${hold} days; ${p.name} has run ${ageText} with no token on record, and tenure is what this board rewards.`, `the ${cap} stays deployed or locked`, `${hold} days`),
    step(`Check ${p.name}'s official app and docs for a points or rewards page before withdrawing; never pay a wallet to claim anything.`, '$0 to check, and ignore any claim fee', '10 minutes'),
    step(`Log the wallet address, every transaction hash and the exit rule, then unwind in the same order on ${chainList(p)}.`, `$0 plus about $${gas} of exit gas`, '10 minutes to log, 15 minutes to exit'),
  ];
}

// ---------------------------------------------------------------- build and write

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot, farmPlan);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}
const radar = buildRadar(snapshot, board);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyTree(from: string, to: string, root = from): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const files: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const dst = join(to, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      files.push(...copyTree(src, dst, root));
    } else if (st.isFile()) {
      copyFileSync(src, dst);
      files.push(relative(root, src));
    }
  }
  return files;
}

function resetDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

resetDir(join(out, 'dashboard'));
resetDir(join(out, 'screenshots'));
const dashFiles = copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyTree(join(here, 'screenshots'), join(out, 'screenshots'));

if (dashFiles.length === 0 || !dashFiles.includes('index.html')) {
  process.stderr.write('token radar: dashboard/ must hold index.html and its source\n');
  process.exit(1);
}
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images; hand in 3 or 4\n`);
  process.exit(1);
}
let dashBytes = 0;
for (const rel of dashFiles) {
  const st = statSync(join(out, 'dashboard', rel));
  dashBytes += st.size;
  if (st.size > MAX_DASH_BYTES) {
    process.stderr.write(`token radar: dashboard/${rel} is too large\n`);
    process.exit(1);
  }
}
if (dashBytes > MAX_DASH_BYTES) {
  process.stderr.write('token radar: dashboard/ source is over 4 MiB\n');
  process.exit(1);
}
for (const rel of shots) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(rel)) {
    process.stderr.write(`token radar: screenshots/${rel} has a name the gate refuses\n`);
    process.exit(1);
  }
  if (statSync(join(out, 'screenshots', rel)).size > MAX_SHOT_BYTES) {
    process.stderr.write(`token radar: screenshots/${rel} is over 512 KiB\n`);
    process.exit(1);
  }
}

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), dossier);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${radar.pre_token_size} with no token on record, ${radar.screened_size} exchange/product records screened out, ${board.length} ranked` +
    `; ${radar.live_total} live-token protocols set aside\n` +
    `token radar: top value ${dollars(board[0]?.implied_value_usd ?? 0)} ${board[0]?.name ?? ''}; wrote ${join(out, 'board.json')}, ` +
    `${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images), ` +
    `${join(out, 'dossier.json')} (${dossier.length} bytes)\n`,
);

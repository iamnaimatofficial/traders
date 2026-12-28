// Tests the shop together with a real POS: node tests/pos/run.mjs [--keep] [playwright options]
//
// Makes an empty database, starts the POS on it, fills it through the POS's own API, builds the shop against it
// and runs the browser tests. With --keep everything stays up afterwards, to look at: http://localhost:3101.
//
// POS_TEST_DATABASE says which PostgreSQL to use, without a database name: postgresql://user:password@127.0.0.1:5499
// The database "shop_browser_test" on it is thrown away and made again.
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const shopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const serverRoot = path.resolve(shopRoot, '../server');
const POS = 4012;
const DOOR = 4011; // The shop goes through here, so a test can shut it.
const SHOP = 3101;
const AWAY_DOOR = 4013; // A second shop, built while its door is shut.
const AWAY_SHOP = 3102;
const KEY = 'browser-test-key-0123456789-abcdefghijk';
const OWNER = { email: 'owner@shop.test', password: 'CorrectHorse1!' };

const place = process.env.POS_TEST_DATABASE?.replace(/\/+$/, '');
if (!place) throw new Error('Set POS_TEST_DATABASE to a PostgreSQL for tests, such as postgresql://user:password@127.0.0.1:5499');
if (['', '5432'].includes(new URL(place).port)) throw new Error('Port 5432 is where real data usually lives. Use a PostgreSQL for tests on another port.');
const DATABASE_URL = `${place}/shop_browser_test`;

const work = mkdtempSync(path.join(tmpdir(), 'shop-pos-'));
const running = [];
const start = (name, args, cwd, env) => {
  const log = openSync(path.join(work, `${name}.log`), 'a');
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', log, log] });
  running.push(child);
  return child;
};
const answers = async (url) => {
  for (let tries = 0; tries < 240; tries += 1) {
    if (await fetch(url).then(() => true, () => false)) return;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`Nothing answers at ${url}. The logs are in ${work}`);
};

async function emptyDatabase() {
  const { Client } = createRequire(path.join(serverRoot, 'package.json'))('pg');
  const client = new Client({ connectionString: `${place}/postgres` });
  await client.connect();
  await client.query('DROP DATABASE IF EXISTS shop_browser_test WITH (FORCE)');
  await client.query('CREATE DATABASE shop_browser_test');
  await client.end();
  execSync('npx prisma migrate deploy', { cwd: serverRoot, env: { ...process.env, DATABASE_URL }, stdio: 'ignore' });
}

/** "up", "down" (nobody answers), "off" (the POS has no online shop), or "lose": the next order arrives, but its answer never comes back. */
const makeDoor = (door) => createServer((from, to) => {
  if (from.url === '/__door') {
    from.on('data', (mode) => (door = String(mode))).on('end', () => to.end());
    return;
  }
  if (door === 'off') return void to.writeHead(404, { 'content-type': 'application/json' }).end('{"error":{"code":"NOT_FOUND","message":"The requested endpoint does not exist."}}');
  if (door === 'down') return void from.socket.destroy();
  const lose = door === 'lose' && from.url === '/api/shop/orders';
  if (lose) door = 'up';
  from.pipe(
    request({ port: POS, host: '127.0.0.1', path: from.url, method: from.method, headers: from.headers }, (answer) => {
      if (lose) return void answer.resume().on('end', () => from.socket.destroy());
      to.writeHead(answer.statusCode, answer.headers);
      answer.pipe(to);
    }).on('error', () => from.socket.destroy()),
  );
});

const between = makeDoor('up');
const betweenAway = makeDoor('off');

async function fill() {
  const ask = async (method, url, body, cookie) => {
    const isForm = body instanceof FormData;
    const response = await fetch(`http://127.0.0.1:${POS}/api${url}`, { method, headers: { ...(cookie && { cookie }), ...(!isForm && { 'content-type': 'application/json' }) }, body: isForm ? body : JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
    return { data: (await response.json()).data, cookies: response.headers.getSetCookie().map((each) => each.split(';')[0]).join('; ') };
  };
  await ask('POST', '/auth/setup', { name: 'Owner', businessName: 'Naimat Traders', ...OWNER });
  const { cookies } = await ask('POST', '/auth/login', { identifier: OWNER.email, password: OWNER.password });
  const add = async (url, body) => (await ask('POST', url, body, cookies)).data;

  const units = Object.fromEntries((await (await fetch(`http://127.0.0.1:${POS}/api/units?pageSize=100`, { headers: { cookie: cookies } })).json()).data.map(({ id, name }) => [name, id]));
  const nimko = await add('/categories', { name: 'Nimko and papar' });
  const drinks = await add('/categories', { name: 'Cold drinks' });
  const type = await add('/customer-types', { name: 'Shop' });
  const customer = await add('/customers', { name: 'Private Name In The Books', phone: '0300 0000000', typeId: type.id });

  const products = {};
  let sku = 0;
  const product = async (key, name, category, price, packs, stock, more = {}) => {
    sku += 1;
    const made = await add('/products', { name, sku: `T-${sku}`, categoryId: category.id, unit: 'pcs', purchasePrice: '1', sellingPrice: price, units: packs.map(([unit, conversion, sellingPrice]) => ({ unitId: units[unit], conversion, sellingPrice })), showOnline: true, ...more });
    if (stock !== '0') await add('/stock/movements', { productId: made.id, movementType: 'OPENING', quantity: stock });
    products[key] = { id: made.id, name, pcs: made.baseUnitId, ...Object.fromEntries(packs.map(([unit]) => [unit, units[unit]])) };
  };
  await product('steady', 'Spicy Nimko', nimko, '10', [['ctn', '60', '540']], '600000', { featured: true, description: 'Hot and crunchy.' });
  await product('three', 'Party Mix', nimko, '12.50', [['box', '12', '140'], ['ctn', '60', '690']], '3000');
  await product('single', 'Mango Juice', drinks, '1250.50', [], '500');
  await product('none', 'Empty Shelf Cola', drinks, '80', [], '0');
  await product('hidden', 'Secret Product', drinks, '80', [], '100', { showOnline: false });
  // One of each for the phone tests and one for the computer tests, because these get changed.
  for (const project of ['phone', 'computer']) {
    await product(`last-${project}`, `Last Carton ${project}`, nimko, '26', [['ctn', '48', '1200']], '48', { minimumStock: '100' });
    await product(`price-${project}`, `Price Rise ${project}`, nimko, '10', [['ctn', '60', '1500']], '6000');
    await product(`unit-${project}`, `Unit Taken Away ${project}`, nimko, '10', [['ctn', '60', '1200']], '6000');
    await product(`many-${project}`, `Many ${project}`, nimko, '100', [], '300');
  }
  // A long list, and enough categories to be wider than the page.
  const long = await add('/categories', { name: 'Soap and washing powder' });
  await Promise.all(Array.from({ length: 45 }, (_, index) => product(`soap-${index}`, `Soap ${index + 1}`, long, '50', [], '100', { sku: `S-${index + 1}` })));
  for (const name of ['Spices, pickles and cooking oil', 'Biscuits, cakes and rusks', 'Tea, coffee and dry milk', 'Rice, flour and pulses', 'Paper and cleaning goods']) {
    const category = await add('/categories', { name });
    await product(name, `${name.split(/[ ,]/)[0]} sample`, category, '100', [], '100');
  }
  const picture = new FormData();
  picture.append('image', new Blob([readFileSync(path.join(shopRoot, 'public/icon-192.png'))], { type: 'image/png' }), 'nimko.png');
  await ask('POST', `/products/${products.steady.id}/image`, picture, cookies);
  return { products, customer: customer.id, cookies, pos: `http://127.0.0.1:${POS}`, door: `http://127.0.0.1:${DOOR}/__door`, awayDoor: `http://127.0.0.1:${AWAY_DOOR}/__door`, awayShop: `http://localhost:${AWAY_SHOP}` };
}

const options = process.argv.slice(2);
const keep = options.includes('--keep');
let failed = 1;
try {
  await emptyDatabase();
  const posEnv = {
    DATABASE_URL, NODE_ENV: 'development', PORT: String(POS), HOST: '127.0.0.1', APP_ORIGIN: 'http://localhost:5180', JWT_SECRET: 'browser-test-jwt-secret-0123456789-abcdef',
    SHOP_API_KEY: KEY, STORAGE_DRIVER: 'local', UPLOAD_DIR: path.join(work, 'uploads'), WHATSAPP_ENABLED: 'false', LOG_LEVEL: 'info', API_RATE_LIMIT_MAX: '100000',
  };
  start('pos', ['--import', 'tsx', 'src/server.ts'], serverRoot, posEnv);
  await answers(`http://127.0.0.1:${POS}/api/health`);
  await new Promise((done) => between.listen(DOOR, '127.0.0.1', done));
  await new Promise((done) => betweenAway.listen(AWAY_DOOR, '127.0.0.1', done));
  const filled = await fill();

  const shopEnv = { SHOP_LIVE: 'false', SHOP_URL: `http://localhost:${SHOP}`, POS_URL: `http://127.0.0.1:${DOOR}`, POS_KEY: KEY, PICTURES_URL: '', SHOP_PHONE: '03001234567', SHOP_BUILD_DIR: '.next-pos', NEXT_TELEMETRY_DISABLED: '1' };
  const next = path.join(shopRoot, 'node_modules/next/dist/bin/next');
  const awayEnv = { ...shopEnv, SHOP_URL: `http://localhost:${AWAY_SHOP}`, POS_URL: `http://127.0.0.1:${AWAY_DOOR}`, SHOP_BUILD_DIR: '.next-pos-away' };
  const open = async (name, port, env) => {
    const built = start(`${name}-build`, [next, 'build'], shopRoot, env);
    if (await new Promise((done) => built.on('exit', done))) throw new Error(`The shop did not build.\n${readFileSync(path.join(work, `${name}-build.log`), 'utf8').slice(-3000)}`);
    start(name, [next, 'start', '-p', String(port)], shopRoot, env);
    await answers(`http://localhost:${port}/`);
  };
  await Promise.all([open('shop', SHOP, shopEnv), open('away', AWAY_SHOP, awayEnv)]);

  const tests = spawn(process.execPath, [path.join(shopRoot, 'node_modules/@playwright/test/cli.js'), 'test', '-c', 'tests/pos', ...options.filter((option) => option !== '--keep')], {
    cwd: shopRoot,
    env: { ...process.env, POS_FILLED: JSON.stringify(filled), POS_LOG: path.join(work, 'pos.log'), SHOP_LOG: path.join(work, 'shop.log') },
    stdio: 'inherit',
  });
  failed = await new Promise((done) => tests.on('exit', done));
  if (keep) {
    console.log(`\nThe shop is at http://localhost:${SHOP}, the POS at http://127.0.0.1:${POS}, the logs in ${work}. Ctrl+C stops them.`);
    await new Promise((done) => process.once('SIGINT', done));
  }
} finally {
  for (const each of [between, betweenAway]) {
    each.closeAllConnections();
    each.close();
  }
  for (const child of running) child.kill();
  if (!failed) rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed);

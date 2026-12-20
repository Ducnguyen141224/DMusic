import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

// Run against a native Windows debug build with an isolated fixture library.
const browser = await chromium.connectOverCDP(process.env.DMUSIC_CDP_URL || 'http://127.0.0.1:9228');
const context = browser.contexts()[0];
const main = context.pages().find(p => !p.url().includes('widget=1'));
assert(main, 'Native main WebView is required');
const call = (command, args) => main.evaluate(([c,a]) => window.__TAURI_INTERNALS__.invoke(c,a), [command,args]);
await main.reload({waitUntil:'domcontentloaded'});
await main.locator('.main-nav').getByRole('button',{name:'Nhạc trên thiết bị',exact:true}).click();
const play = async index => {
  const row = main.locator('main .track-row').filter({hasText:`Widget sync ${index}`});
  await row.locator('.track-title').click();
  await expect.poll(()=>main.locator('audio').evaluate(a=>!a.paused && a.currentTime>0)).toBe(true);
};
await play(0);
// The snapshot must exist before pinning, including after a missed pin notification.
await expect.poll(()=>call('widget_state').then(s=>s.title)).toBe('Widget sync 0');
await call('pin_system_widget');
await expect.poll(()=>context.pages().some(p=>p.url().includes('widget=1'))).toBe(true);
const widget = context.pages().find(p=>p.url().includes('widget=1'));
await expect(widget.locator('.dw-title-line strong')).toHaveText('Widget sync 0');
await play(1);
await expect(widget.locator('.dw-title-line strong')).toHaveText('Widget sync 1');
await widget.getByRole('button',{name:'Tạm dừng',exact:true}).click();
await expect.poll(()=>main.locator('audio').evaluate(a=>a.paused)).toBe(true);
await widget.getByRole('button',{name:'Phát',exact:true}).click();
await expect.poll(()=>main.locator('audio').evaluate(a=>!a.paused)).toBe(true);
await call('plugin:window|close',{label:'main'});
const before = await call('widget_state').then(s=>s.position);
await expect.poll(()=>call('widget_state').then(s=>s.position),{timeout:10000}).toBeGreaterThan(before+2);
await widget.getByRole('button',{name:'Mở DMusic',exact:true}).click();
await widget.evaluate(()=>{document.querySelector('.desktop-widget').scrollTop=0;});
await main.screenshot({path:'test-results/widget-desktop-main.png'});
await widget.screenshot({path:'test-results/widget-desktop-sync.png'});
await widget.getByRole('button',{name:'Tạm dừng',exact:true}).click();
console.log('PASS Windows: snapshot before pin, track synchronization, widget pause/resume, hidden-main progress');
// Disconnect only: the app stays open for visual inspection.
await browser.close();

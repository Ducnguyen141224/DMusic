import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true,channel:'chrome'});
try {
  const page = await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.goto('http://127.0.0.1:1420');
  await expect(page.locator('.home-hero-hub')).toBeVisible();
  for (const width of [320,360,393,430]) {
    await page.setViewportSize({width,height:852});
    const metrics = await page.evaluate(()=>{
      const hero=document.querySelector('.home-hero-hub').getBoundingClientRect();
      const card=document.querySelector('.deck-widget').getBoundingClientRect();
      const grid=document.querySelector('.widget-deck-grid').getBoundingClientRect();
      return {width:innerWidth,hero:hero.height,overflow:document.documentElement.scrollWidth>innerWidth,
        cardFits:card.left>=grid.left && card.right<=grid.right+1};
    });
    assert(!metrics.overflow && metrics.cardFits && metrics.hero<430,JSON.stringify(metrics));
    console.log('PASS mobile home',metrics);
  }
  await page.setViewportSize({width:393,height:852});
  await page.screenshot({path:'test-results/home-mobile-final.png'});
  await page.locator('.widget-deck-section').scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/home-quick-controls-final.png'});
} finally {await browser.close();}

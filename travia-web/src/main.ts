import './style.css';
import { Game } from './Game';
import { loadGfx } from './config/feel';

loadGfx();

function fail(msg: string): void {
  const st = document.getElementById('start');
  if (st) st.innerHTML = `<div class="inner"><h1 style="font-size:32px">실행할 수 없습니다</h1><div class="foot" style="font-size:14px">${msg}</div></div>`;
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
try {
  const test = document.createElement('canvas');
  if (!test.getContext('webgl2')) throw new Error('webgl2');
  const game = new Game(canvas);
  game.start().catch((e: unknown) => {
    console.error(e);
    fail('게임을 시작하는 중 오류가 발생했습니다. 콘솔을 확인하세요.');
  });
} catch (e) {
  console.error(e);
  fail('이 브라우저는 WebGL2를 지원하지 않습니다. 최신 Chrome / Edge / Firefox / Safari에서 실행하세요.');
}

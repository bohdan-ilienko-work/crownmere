import { useEffect, useMemo, useRef, useState } from 'react';
import { BATTLE_TICK_MS } from '@crownmere/simulation';
import { Board } from '../view/Board';
import { RENDER_PROFILES, percentile, type RenderMetrics, type RenderProfile } from '../view/diagnostics';
import { STRESS_BOUNDS, STRESS_TICKS, stressBattle, stressFrame, stressStep, type StressFrame, type StressPopulation } from '../view/stressScenario';
import { Button } from './ui';

type RunMode = 'simulation' | 'render' | 'full';
const modes: Record<RunMode, string> = { simulation: 'Симуляция', render: 'Готовый повтор', full: 'Бой и графика' };
const profiles: readonly RenderProfile[] = ['basic', 'high'];
const populations: readonly StressPopulation[] = [120, 240, 480];
const freshSimulation = { p50: 0, p95: 0, ticks: 0 };
const format = (value: number) => value.toLocaleString('ru', { maximumFractionDigits: 2 });

function prepareReplay(population: StressPopulation, seed: number, ready: (frames: StressFrame[]) => void) {
  const battle = stressBattle(population, seed);
  const frames = [stressFrame(battle)];
  let request = 0;
  function batch() {
    const start = performance.now();
    do {
      stressStep(battle);
      frames.push(stressFrame(battle));
      if (battle.tick >= STRESS_TICKS || battle.result) {
        ready(frames);
        return;
      }
    } while (performance.now() - start < 8);
    request = window.setTimeout(batch, 0);
  }
  request = window.setTimeout(batch, 0);
  return () => window.clearTimeout(request);
}

export function PerformanceLab() {
  const [population, setPopulation] = useState<StressPopulation>(480);
  const [seed, setSeed] = useState(20261216);
  const [mode, setMode] = useState<RunMode>('full');
  const [profile, setProfile] = useState<RenderProfile>('basic');
  const [adaptive, setAdaptive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [revision, setRevision] = useState(0);
  const [replay, setReplay] = useState<StressFrame[] | null>(null);
  const [initial] = useState(() => stressBattle(population, seed));
  const [frame, setFrame] = useState(() => stressFrame(initial));
  const [metrics, setMetrics] = useState<RenderMetrics | null>(null);
  const [simMetrics, setSimMetrics] = useState(freshSimulation);
  const [cycle, setCycle] = useState(0);
  const [signature, setSignature] = useState('');
  const [selected, setSelected] = useState<string>();
  const runner = useRef({ battle: initial, index: 0, ticks: 0, loops: 0, samples: [] as number[] });
  const frameLog = useRef<RenderMetrics[]>([]);
  const goal = RENDER_PROFILES[profile];
  const ready = mode !== 'render' || replay !== null;

  function restart() {
    setRevision((value) => value + 1);
    setPlaying(false);
  }

  useEffect(() => {
    const battle = stressBattle(population, seed);
    runner.current = { battle, index: 0, ticks: 0, loops: 0, samples: [] };
    frameLog.current = [];
    setFrame(stressFrame(battle));
    setMetrics(null);
    setSimMetrics(freshSimulation);
    setCycle(0);
    setSignature('');
    setSelected(undefined);
    setReplay(null);
    if (mode === 'render') return prepareReplay(population, seed, setReplay);
  }, [mode, population, revision, seed]);

  useEffect(() => {
    if (!metrics) return;
    frameLog.current.push(metrics);
    if (frameLog.current.length > 900) frameLog.current.shift();
  }, [metrics]);

  useEffect(() => {
    if (!playing || !ready) return;
    let animation = 0;
    let last = performance.now();
    let elapsed = 0;
    const run = runner.current;
    function resetClock() { last = performance.now(); elapsed = 0; }

    function update(time: number) {
      animation = requestAnimationFrame(update);
      if (document.hidden) { last = time; elapsed = 0; return; }
      elapsed += Math.min(250, time - last);
      last = time;
      if (elapsed < BATTLE_TICK_MS) return;
      let snapshot: StressFrame | undefined;
      while (elapsed >= BATTLE_TICK_MS) {
        elapsed -= BATTLE_TICK_MS;
        let finished: boolean;
        if (mode === 'render' && replay) {
          snapshot = replay[++run.index];
          finished = run.index >= replay.length - 1;
        } else {
          const start = performance.now();
          stressStep(run.battle);
          run.samples.push(performance.now() - start);
          run.ticks += 1;
          finished = run.battle.result !== null || run.battle.tick >= STRESS_TICKS;
          if (finished || mode === 'full' || run.ticks % 5 === 0) snapshot = stressFrame(run.battle);
          if (run.samples.length >= 40) {
            setSimMetrics({ ticks: run.ticks, p50: percentile(run.samples, 0.5), p95: percentile(run.samples, 0.95) });
            run.samples.length = 0;
          }
        }
        if (finished) {
          if (snapshot) setSignature(snapshot.signature);
          setCycle(++run.loops);
          run.index = 0;
          if (mode !== 'render') run.battle = stressBattle(population, seed);
        }
      }
      if (snapshot) setFrame(snapshot);
    }
    animation = requestAnimationFrame(update);
    document.addEventListener('visibilitychange', resetClock);
    return () => {
      cancelAnimationFrame(animation);
      document.removeEventListener('visibilitychange', resetClock);
    };
  }, [mode, playing, population, ready, replay, seed]);

  const markers = useMemo(() => selected ? frame.markers.map((marker) => ({ ...marker, selected: selected === marker.id })) : frame.markers,
    [frame, selected]);

  function saveReport() {
    const summary = {
      version: 1, date: new Date().toISOString(), graphics: mode === 'simulation' ? null : 'WebGL 2',
      userAgent: navigator.userAgent, screen: { width: screen.width, height: screen.height, density: devicePixelRatio },
      scenario: 'willow-assault', population, seed, mode, profile, adaptive, cycles: cycle, fingerprint: signature || frame.signature,
      simulation: simMetrics, windows: frameLog.current,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `crownmere-${mode}-${population}-${seed}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  return <main className="perf-lab">
    <style>{labStyles}</style>
    <header className="perf-header"><div><small>Коронный плёс</small><h1>Профилирование боя</h1></div><a href={location.pathname}>В игру</a></header>
    <div className="perf-layout">
      <section className="perf-controls" aria-label="Параметры прогона">
        <label>Нагрузка<select value={population} onChange={(event) => { setPopulation(Number(event.target.value) as StressPopulation); restart(); }}>
          {populations.map((amount) => <option key={amount} value={amount}>{amount} бойцов</option>)}
        </select></label>
        <label>Режим<select value={mode} onChange={(event) => { setMode(event.target.value as RunMode); restart(); }}>
          {(Object.keys(modes) as RunMode[]).map((value) => <option key={value} value={value}>{modes[value]}</option>)}
        </select></label>
        <label>Профиль<select value={profile} onChange={(event) => { setProfile(event.target.value as RenderProfile); restart(); }}>
          {profiles.map((value) => <option key={value} value={value}>{RENDER_PROFILES[value].fps} FPS · {Math.round(RENDER_PROFILES[value].scale * 100)}%</option>)}
        </select></label>
        <label>Зерно<input type="number" min="0" max="4294967295" step="1" value={seed}
          onChange={(event) => { setSeed(Math.trunc(Number(event.target.value)) >>> 0); restart(); }} /></label>
        <label className="perf-toggle"><input type="checkbox" checked={adaptive}
          onChange={(event) => { setAdaptive(event.target.checked); restart(); }} /> Адаптивное разрешение</label>
        <div className="perf-actions">
          <Button primary disabled={!ready} onClick={() => setPlaying((value) => !value)}>{playing ? 'Пауза' : frame.tick ? 'Продолжить' : 'Запустить'}</Button>
          <Button onClick={restart}>Сначала</Button>
        </div>
        <Button onClick={saveReport} disabled={!metrics && !simMetrics.ticks}>Скачать замеры</Button>
      </section>
      <section className="perf-main" aria-label="Сцена и замеры">
        <div className="perf-board">
          {mode !== 'simulation' ? <Board mode="battle" bounds={STRESS_BOUNDS} markers={markers} cameraKey={revision}
            paused={!playing} continuousRender={playing} renderProfile={profile} adaptiveQuality={adaptive}
            onMetrics={setMetrics} onSelect={({ markerId }) => setSelected(markerId)} /> :
            <div className="perf-no-board"><strong>Симуляция без графики</strong><span>20 тактов в секунду, AI 4 раза в секунду</span></div>}
          {!ready && <div className="perf-no-board" role="status">Готовим запись боя…</div>}
          <div className="perf-badge">{frame.figures} бойцов · Такт {frame.tick} · Повторы {cycle}</div>
        </div>
        <dl className="perf-stats">
          <div><dt>Кадры в секунду</dt><dd>{metrics ? format(metrics.fps) : '—'}</dd></div>
          <div><dt>Интервал p50 / p95</dt><dd>{metrics ? `${format(metrics.p50)} / ${format(metrics.p95)} мс` : '—'}</dd><small>Цель p95 ≤ {goal.p95} мс</small></div>
          <div><dt>Паузы &gt; 100 мс</dt><dd>{metrics?.pauses ?? '—'}</dd></div>
          <div><dt>Такт p50 / p95</dt><dd>{simMetrics.ticks ? `${format(simMetrics.p50)} / ${format(simMetrics.p95)} мс` : '—'}</dd></div>
          <div><dt>Отрисовка / GPU p95</dt><dd>{metrics ? `${format(metrics.renderCpuP95)} / ${metrics.gpuP95 === null ? '—' : format(metrics.gpuP95)} мс` : '—'}</dd>
            <small>{metrics ? `${metrics.drawCalls} команд · матрицы ${format(metrics.matrixCpuP95)} мс` : 'Время CPU и GPU измеряется отдельно'}</small></div>
          <div><dt>Буфер / масштаб</dt><dd>{metrics ? `${metrics.width} × ${metrics.height}` : '—'}</dd><small>{metrics ? `${Math.round(metrics.scale * 100)}%` : 'Размер в пикселях'}</small></div>
          <div><dt>Загрузка / касание</dt><dd>{metrics ? `${format(metrics.firstFrameMs ?? 0)} / ${metrics.inputMs === null ? '—' : format(metrics.inputMs)} мс` : '—'}</dd></div>
          <div><dt>Отпечаток прогона</dt><dd className="perf-fingerprint">{signature || frame.signature}</dd><small>{signature ? 'Последний завершённый повтор' : 'Текущий такт'}</small></div>
        </dl>
      </section>
    </div>
  </main>;
}

const labStyles = `
.perf-lab{padding: max(14px,env(safe-area-inset-top)) max(14px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left));max-width:1450px;margin:auto}
.perf-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:12px}
.perf-header small,.perf-stats dt,.perf-controls label{color:var(--muted);font-size:.77rem}
.perf-header h1{font:600 clamp(21px,4vw,36px)/1.2 Literata,Georgia,serif}
.perf-header a{display:grid;place-items:center;min-height:44px;padding:0 12px;color:var(--leaf);font-weight:700;text-decoration:none}
.perf-layout{display:grid;grid-template-columns: minmax(144px,210px) minmax(0,1fr);gap:14px;align-items:start}
.perf-controls{display:grid;gap:10px;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
.perf-controls label{display:grid;gap:4px}
.perf-controls select,.perf-controls input[type=number]{background:var(--deep);color:var(--ink);border:1px solid var(--line);border-radius:5px;font:inherit;font-size:.9rem;min-height:44px;padding:5px;width:100%}
.perf-controls .perf-toggle{min-height:44px;display:flex;align-items:center;gap:7px}
.perf-actions{display:grid;gap:5px}
.perf-main{display:grid;gap:10px;min-width:0}
.perf-board{position:relative;min-height:230px;height:clamp(230px,55dvh,650px);overflow:hidden;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
.perf-no-board{position:absolute;inset:0;display:grid;place-content:center;text-align:center;gap:5px;background:var(--surface);font-size:.85rem}
.perf-no-board span{color:var(--muted)}
.perf-badge{position:absolute;top:8px;left:8px;pointer-events:none;color:var(--ink);background:#193329f1;border:1px solid var(--line);padding:4px 8px;border-radius:4px;font-size:.74rem}
.perf-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:7px}
.perf-stats > div{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:7px 8px;min-width:0}
.perf-stats dd{margin-top:3px;font-size:clamp(.8rem,2.4vw,1.16rem);font-weight:700;color:var(--leaf)}
.perf-stats small{color:var(--hint);line-height:1.2;display:block;font-size:.7rem}
.perf-fingerprint{font-family:ui-monospace,monospace}
@media (max-width:510px){.perf-layout{grid-template-columns:1fr}.perf-controls{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-height:430px) and (min-width:511px){.perf-header{margin-bottom:5px}.perf-board{height:62dvh;min-height:170px}.perf-controls{gap:4px;padding:7px}}
`;

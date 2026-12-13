// Promise-based wrapper around the Stockfish 19 (lite, single-threaded) WASM worker.
// Every search is serialized through a queue so output never mixes between jobs.

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`;

export class Engine {
  constructor(name = 'engine') {
    this.name = name;
    this.worker = new Worker(ENGINE_URL);
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.options = {};
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const l of [...this.listeners]) l(line);
    };
    this.ready = this._init();
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  waitFor(pred) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (pred(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  async _init() {
    this.send('uci');
    await this.waitFor((l) => l === 'uciok');
    this.send('setoption name Hash value 32');
    await this.isReady();
  }

  async isReady() {
    this.send('isready');
    await this.waitFor((l) => l === 'readyok');
  }

  setOption(name, value) {
    if (this.options[name] === value) return;
    this.options[name] = value;
    this.send(`setoption name ${name} value ${value}`);
  }

  _enqueue(job) {
    const run = this.queue.then(() => this.ready).then(job);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Stops the running search (its promise still resolves with partial results). */
  stop() {
    this.send('stop');
  }

  newGame() {
    this.send('stop');
    return this._enqueue(async () => {
      this.send('ucinewgame');
      await this.isReady();
    });
  }

  /**
   * Analyse a position.
   * Returns { bestmove, lines: [{ multipv, depth, cp, mate, pv: [uci...] }] }
   * Scores are converted to WHITE's point of view.
   */
  analyze(fen, { depth = 16, movetime, multipv = 1, nodes, limitElo = null, onInfo } = {}) {
    return this._enqueue(async () => {
      if (limitElo) {
        this.setOption('UCI_LimitStrength', 'true');
        this.setOption('UCI_Elo', limitElo);
      } else {
        this.setOption('UCI_LimitStrength', 'false');
      }
      this.setOption('MultiPV', multipv);
      this.send(`position fen ${fen}`);
      await this.isReady();

      const whiteToMove = fen.split(' ')[1] === 'w';
      const lines = [];
      const onLine = (line) => {
        if (!line.startsWith('info ') || !line.includes(' pv ') || !line.includes(' score ')) return;
        if (line.includes('lowerbound') || line.includes('upperbound')) return;
        const tok = line.split(' ');
        const get = (k) => tok[tok.indexOf(k) + 1];
        const mpv = tok.includes('multipv') ? parseInt(get('multipv'), 10) : 1;
        const si = tok.indexOf('score');
        const type = tok[si + 1];
        let val = parseInt(tok[si + 2], 10);
        if (!whiteToMove) val = -val;
        const entry = {
          multipv: mpv,
          depth: parseInt(get('depth'), 10),
          cp: type === 'cp' ? val : null,
          mate: type === 'mate' ? val : null,
          pv: tok.slice(tok.indexOf('pv') + 1),
        };
        lines[mpv - 1] = entry;
        if (onInfo && mpv === 1) onInfo(entry);
      };
      this.listeners.add(onLine);
      let go = `go depth ${depth}`;
      if (movetime) go += ` movetime ${movetime}`;
      if (nodes) go += ` nodes ${nodes}`;
      this.send(go);
      const bm = await this.waitFor((l) => l.startsWith('bestmove'));
      this.listeners.delete(onLine);
      const bestmove = bm.split(' ')[1];
      return { bestmove: bestmove === '(none)' ? null : bestmove, lines: lines.filter(Boolean) };
    });
  }
}

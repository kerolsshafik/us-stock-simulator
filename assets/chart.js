(function (global) {
  function calcSMA(candles, period) {
    const out = new Array(candles.length).fill(null);
    if (!candles.length || period < 1) return out;
    let sum = 0;
    for (let i = 0; i < candles.length; i++) {
      sum += candles[i].close;
      if (i >= period) sum -= candles[i - period].close;
      if (i >= period - 1) out[i] = Number((sum / period).toFixed(2));
    }
    return out;
  }

  function calcEMA(candles, period) {
    const out = new Array(candles.length).fill(null);
    if (!candles.length || period < 1) return out;
    const k = 2 / (period + 1);
    let prev = candles[0].close;
    out[0] = Number(prev.toFixed(2));
    for (let i = 1; i < candles.length; i++) {
      prev = candles[i].close * k + prev * (1 - k);
      out[i] = Number(prev.toFixed(2));
    }
    return out;
  }

  function calcRSI(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    out[period] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));

    for (let i = period + 1; i < candles.length; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      const g = diff > 0 ? diff : 0;
      const l = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + g) / period;
      avgLoss = (avgLoss * (period - 1) + l) / period;
      out[i] = avgLoss === 0 ? 100 : Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
    }
    return out;
  }

  class StockChartRenderer {
    constructor(canvas, tooltipEl, options = {}) {
      this.canvas = canvas;
      this.tooltipEl = tooltipEl;
      this.options = options;
      this.stock = null;
      this.hoverIndex = -1;
      this.selectedIndex = -1;
      this._layout = null;

      this.canvas.addEventListener("mousemove", e => this._onMove(e));
      this.canvas.addEventListener("mouseleave", () => {
        this.hoverIndex = -1;
        this.draw();
      });
      this.canvas.addEventListener("click", e => this._onClick(e));
      global.addEventListener("resize", () => this.draw());
    }

    setData(stock, selectedIndex = -1) {
      this.stock = stock;
      this.selectedIndex = selectedIndex;
      this.draw();
    }

    _indexFromEvent(e) {
      if (!this._layout || !this.stock?.candles?.length) return -1;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const { padLeft, plotW, count } = this._layout;
      if (x < padLeft || x > padLeft + plotW) return -1;
      const step = plotW / count;
      return Math.max(0, Math.min(count - 1, Math.floor((x - padLeft) / step)));
    }

    _onMove(e) {
      const idx = this._indexFromEvent(e);
      if (idx !== this.hoverIndex) {
        this.hoverIndex = idx;
        this.draw();
      }
    }

    _onClick(e) {
      const idx = this._indexFromEvent(e);
      if (idx >= 0 && typeof this.options.onSelectCandle === "function") {
        this.selectedIndex = idx;
        this.options.onSelectCandle(idx, this.stock.candles[idx]);
        this.draw();
      }
    }

    draw() {
      const stock = this.stock;
      if (!stock || !stock.candles || !stock.candles.length) return;

      const dpr = global.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      const ctx = this.canvas.getContext("2d");
      ctx.scale(dpr, dpr);

      const W = rect.width;
      const H = rect.height;
      const candles = stock.candles;
      const ind = stock.indicators || {};
      const showRsi = Boolean(ind.rsi?.enabled);
      const showVol = Boolean(ind.volume?.enabled);

      const padLeft = 14;
      const padRight = 66;
      const padTop = 44;
      const padBottom = 26;
      const plotW = W - padLeft - padRight;
      const rsiHeight = showRsi ? Math.max(76, H * 0.19) : 0;
      const rsiGap = showRsi ? 16 : 0;
      const mainH = H - padTop - padBottom - rsiHeight - rsiGap;

      this._layout = { padLeft, plotW, count: candles.length };

      ctx.fillStyle = "#080d19";
      ctx.fillRect(0, 0, W, H);

      const sma = ind.sma?.enabled ? calcSMA(candles, Number(ind.sma.period) || 7) : [];
      const ema = ind.ema?.enabled ? calcEMA(candles, Number(ind.ema.period) || 14) : [];
      const rsi = showRsi ? calcRSI(candles, Number(ind.rsi?.period) || 14) : [];

      let minP = Infinity;
      let maxP = -Infinity;
      candles.forEach(c => {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
      });
      [stock.levels?.support, stock.levels?.resistance, stock.levels?.target].forEach(lvl => {
        if (typeof lvl === "number" && Number.isFinite(lvl) && lvl > 0) {
          if (lvl < minP) minP = lvl;
          if (lvl > maxP) maxP = lvl;
        }
      });
      if (minP === maxP) {
        minP -= 1;
        maxP += 1;
      }
      const pPad = (maxP - minP) * 0.1;
      minP -= pPad;
      maxP += pPad;

      const yOf = price => padTop + ((maxP - price) / (maxP - minP)) * mainH;
      const step = plotW / candles.length;
      const xOf = idx => padLeft + idx * step + step / 2;

      // Grid + Price Axis
      ctx.strokeStyle = "rgba(148, 163, 184, 0.11)";
      ctx.fillStyle = "#64748b";
      ctx.font = "11px monospace";
      ctx.textAlign = "left";
      for (let g = 0; g <= 5; g++) {
        const py = padTop + (mainH * g) / 5;
        const pVal = maxP - ((maxP - minP) * g) / 5;
        ctx.beginPath();
        ctx.moveTo(padLeft, py);
        ctx.lineTo(padLeft + plotW, py);
        ctx.stroke();
        ctx.fillText(pVal.toFixed(2), padLeft + plotW + 6, py + 4);
      }

      // Volume bars inside bottom 18% of main chart
      if (showVol) {
        const maxVol = Math.max(...candles.map(c => c.volume || 0), 1);
        const volZone = mainH * 0.18;
        candles.forEach((c, i) => {
          const vh = ((c.volume || 0) / maxVol) * volZone;
          const bw = Math.max(2, step * 0.58);
          ctx.fillStyle = c.close >= c.open ? "rgba(34,197,94,0.22)" : "rgba(239,68,68,0.22)";
          ctx.fillRect(xOf(i) - bw / 2, padTop + mainH - vh, bw, vh);
        });
      }

      // Support / Resistance / Target Lines
      const drawLevel = (val, color, label) => {
        if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return;
        const y = yOf(val);
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.fillRect(padLeft + plotW + 2, y - 9, 60, 18);
        ctx.fillStyle = "#080d19";
        ctx.font = "bold 10px monospace";
        ctx.fillText(`${val.toFixed(2)}`, padLeft + plotW + 6, y + 3);
        ctx.fillStyle = color;
        ctx.fillText(label, padLeft + 6, y - 4);
        ctx.restore();
      };

      drawLevel(stock.levels?.support, "#22c55e", "Support");
      drawLevel(stock.levels?.resistance, "#ef4444", "Resistance");
      drawLevel(stock.levels?.target, "#a855f7", "Target");

      // Selected candle highlight
      if (this.selectedIndex >= 0 && this.selectedIndex < candles.length) {
        ctx.fillStyle = "rgba(59, 130, 246, 0.14)";
        ctx.fillRect(padLeft + this.selectedIndex * step, padTop, step, mainH);
      }

      // Chart Type: Line/Area or Candlesticks
      if (stock.chart_type === "line") {
        const lastUp = candles[candles.length - 1].close >= candles[0].open;
        const lineColor = lastUp ? "#22c55e" : "#ef4444";
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + mainH);
        grad.addColorStop(0, lastUp ? "rgba(34,197,94,0.32)" : "rgba(239,68,68,0.32)");
        grad.addColorStop(1, "rgba(8,13,25,0)");

        ctx.beginPath();
        candles.forEach((c, i) => {
          const x = xOf(i);
          const y = yOf(c.close);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        ctx.lineTo(xOf(candles.length - 1), padTop + mainH);
        ctx.lineTo(xOf(0), padTop + mainH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      } else {
        const cw = Math.max(3, Math.min(18, step * 0.62));
        candles.forEach((c, i) => {
          const x = xOf(i);
          const isUp = c.close >= c.open;
          const color = isUp ? "#22c55e" : "#ef4444";
          const yOpen = yOf(c.open);
          const yClose = yOf(c.close);
          const yHigh = yOf(c.high);
          const yLow = yOf(c.low);

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(x, yHigh);
          ctx.lineTo(x, yLow);
          ctx.stroke();

          ctx.fillStyle = color;
          const top = Math.min(yOpen, yClose);
          const h = Math.max(2, Math.abs(yClose - yOpen));
          ctx.fillRect(x - cw / 2, top, cw, h);
        });
      }

      // Draw MA Overlays
      const drawCurve = (vals, color) => {
        ctx.beginPath();
        let started = false;
        vals.forEach((v, i) => {
          if (v === null) return;
          const x = xOf(i);
          const y = yOf(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.7;
        ctx.stroke();
      };

      if (ind.sma?.enabled) drawCurve(sma, ind.sma.color || "#38bdf8");
      if (ind.ema?.enabled) drawCurve(ema, ind.ema.color || "#f59e0b");

      // RSI Sub-pane
      if (showRsi) {
        const rsiTop = padTop + mainH + rsiGap;
        ctx.strokeStyle = "rgba(148,163,184,0.2)";
        ctx.strokeRect(padLeft, rsiTop, plotW, rsiHeight);

        const ob = Number(ind.rsi?.overbought) || 70;
        const os = Number(ind.rsi?.oversold) || 30;
        const yRsi = v => rsiTop + ((100 - v) / 100) * rsiHeight;

        [ob, 50, os].forEach(lvl => {
          const yy = yRsi(lvl);
          ctx.setLineDash([3, 4]);
          ctx.strokeStyle = lvl === ob ? "rgba(239,68,68,0.45)" : lvl === os ? "rgba(34,197,94,0.45)" : "rgba(148,163,184,0.2)";
          ctx.beginPath();
          ctx.moveTo(padLeft, yy);
          ctx.lineTo(padLeft + plotW, yy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "#64748b";
          ctx.font = "10px monospace";
          ctx.fillText(String(lvl), padLeft + plotW + 6, yy + 3);
        });

        ctx.beginPath();
        let started = false;
        rsi.forEach((v, i) => {
          if (v === null) return;
          const x = xOf(i);
          const y = yRsi(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.strokeStyle = "#c084fc";
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.fillStyle = "#c084fc";
        ctx.font = "bold 10px monospace";
        ctx.fillText(`RSI(${ind.rsi?.period || 14})`, padLeft + 6, rsiTop + 12);
      }

      // X-axis time labels
      ctx.fillStyle = "#64748b";
      ctx.font = "10px monospace";
      const labelStep = Math.max(1, Math.floor(candles.length / 6));
      for (let i = 0; i < candles.length; i += labelStep) {
        ctx.fillText(candles[i].time, xOf(i) - 14, H - 8);
      }

      // Hover crosshair
      const activeIdx = this.hoverIndex >= 0 ? this.hoverIndex : candles.length - 1;
      if (this.hoverIndex >= 0) {
        const hx = xOf(this.hoverIndex);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
        ctx.beginPath();
        ctx.moveTo(hx, padTop);
        ctx.lineTo(hx, H - padBottom);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Update tooltip bar
      if (this.tooltipEl && candles[activeIdx]) {
        const c = candles[activeIdx];
        const chg = c.open ? (((c.close - c.open) / c.open) * 100).toFixed(2) : "0.00";
        const parts = [
          `<b>${c.time}</b>`,
          `O:${c.open.toFixed(2)}`,
          `H:${c.high.toFixed(2)}`,
          `L:${c.low.toFixed(2)}`,
          `C:<span style="color:${c.close >= c.open ? "#22c55e" : "#ef4444"}">${c.close.toFixed(2)} (${chg}%)</span>`,
          `Vol:${c.volume || 0}`
        ];
        if (sma[activeIdx] !== null && sma[activeIdx] !== undefined) {
          parts.push(`<span style="color:${ind.sma.color || "#38bdf8"}">SMA:${sma[activeIdx]}</span>`);
        }
        if (ema[activeIdx] !== null && ema[activeIdx] !== undefined) {
          parts.push(`<span style="color:${ind.ema.color || "#f59e0b"}">EMA:${ema[activeIdx]}</span>`);
        }
        if (rsi[activeIdx] !== null && rsi[activeIdx] !== undefined) {
          parts.push(`<span style="color:#c084fc">RSI:${rsi[activeIdx]}</span>`);
        }
        this.tooltipEl.innerHTML = parts.join(" &nbsp;|&nbsp; ");
      }
    }
  }

  global.StockMath = { calcSMA, calcEMA, calcRSI };
  global.StockChartRenderer = StockChartRenderer;
})(window);

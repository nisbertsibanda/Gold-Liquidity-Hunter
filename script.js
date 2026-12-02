
// GOLD LIQUIDITY HUNTER
// Deriv public market data - signals only
// No automatic trade execution

const APP_ID = 1089;
const SOCKET_URL =
  `wss://ws.derivws.com/websockets/v3?app_id=${APP_ID}`;

let SYMBOL = "frxXAUUSD";
let socket = null;
let candles = { 60: [], 300: [] };
let reconnectTimer = null;
let pingTimer = null;
let reconnectDelay = 5000;
let candleRequestsStarted = false;

const el = id => document.getElementById(id);

function display(id, message, className = "") {
  const node = el(id);
  if (!node) return;
  node.textContent = message;
  node.className = className;
}

function connectDeriv() {
  clearTimeout(reconnectTimer);
  clearInterval(pingTimer);
  candleRequestsStarted = false;

  display("market", "Connecting to Deriv...");
  display("engine", "Waiting for market connection");

  try {
    socket = new WebSocket(SOCKET_URL);
  } catch (error) {
    display("market", "Connection error: " + error.message);
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    reconnectDelay = 5000;

    display("market", "Connected. Checking Gold symbols...");

    pingTimer = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ ping: 1 }));
      }
    }, 30000);

    socket.send(JSON.stringify({
      active_symbols: "brief",
      product_type: "basic"
    }));
  };

  socket.onmessage = event => {
    let data;

    try {
      data = JSON.parse(event.data);
    } catch (error) {
      display("market", "Could not read Deriv response");
      return;
    }

    if (data.error) {
      display("market", "DERIV ERROR: " + data.error.message);
      display("engine", "Check market symbol or connection");
      return;
    }

    // Find the actual XAUUSD market
    if (data.active_symbols) {
      const gold = data.active_symbols.filter(item => {
        const symbol = String(item.symbol || "").toLowerCase();
        const name = String(item.display_name || "").toLowerCase();

        return symbol.includes("xauusd") ||
               name.includes("xauusd");
      });

      if (gold.length === 0) {
        display(
          "market",
          "Connected, but XAUUSD was not found. Gold symbols: " +
          data.active_symbols
            .filter(item =>
              String(item.display_name || "").toLowerCase().includes("gold")
            )
            .map(item => item.symbol)
            .join(", ")
        );

        display("engine", "Waiting for the correct XAUUSD symbol");
        return;
      }

      const preferred = gold.find(item =>
        item.symbol.toLowerCase() === "frxxauusd"
      ) || gold[0];

      SYMBOL = preferred.symbol;

      if (!candleRequestsStarted) {
        candleRequestsStarted = true;
        candles = { 60: [], 300: [] };

        display("market", "XAUUSD found: " + SYMBOL + ". Loading candles...");

        [60, 300].forEach(granularity => {
          socket.send(JSON.stringify({
            ticks_history: SYMBOL,
            style: "candles",
            granularity: granularity,
            count: 100,
            end: "latest",
            subscribe: 1
          }));
        });
      }

      return;
    }

    // Initial candle history
    if (data.candles) {
      const interval = Number(data.echo_req.granularity);

      if (candles[interval]) {
        candles[interval] = data.candles;
        analyseMarket();
      }

      return;
    }

    // Live candle updates
    if (data.candle) {
      const interval = Number(data.echo_req.granularity);

      if (candles[interval]) {
        const list = candles[interval];
        const updated = data.candle;
        const last = list[list.length - 1];

        if (last && Number(last.epoch) === Number(updated.epoch)) {
          list[list.length - 1] = updated;
        } else {
          list.push(updated);
          if (list.length > 150) list.shift();
        }

        analyseMarket();
      }
    }
  };

  socket.onerror = () => {
    display("market", "Connection error reaching Deriv");
  };

  socket.onclose = event => {
    clearInterval(pingTimer);

    display(
      "market",
      "Disconnected. Code: " + event.code +
      " Reason: " + (event.reason || "Not provided")
    );

    scheduleReconnect();
  };
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectDeriv, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 60000);
}

// Detect liquidity sweeps
function detectSweep(data) {
  if (data.length < 12) return null;

  const last = data[data.length - 1];
  const previous = data.slice(-11, -1);

  const high = Math.max(...previous.map(c => Number(c.high)));
  const low = Math.min(...previous.map(c => Number(c.low)));

  if (Number(last.high) > high &&
      Number(last.close) < high) {
    return "SELL";
  }

  if (Number(last.low) < low &&
      Number(last.close) > low) {
    return "BUY";
  }

  return null;
}

// Detect Fair Value Gaps
function detectFVG(data) {
  if (data.length < 3) return null;

  const a = data[data.length - 3];
  const c = data[data.length - 1];

  if (Number(c.low) > Number(a.high)) return "BUY";
  if (Number(c.high) < Number(a.low)) return "SELL";

  return null;
}

// Analyse M1 and M5
function analyseMarket() {
  const m1 = candles[60];
  const m5 = candles[300];

  if (m1.length < 12 || m5.length < 12) {
    display("engine", "Connected - collecting M1 and M5 candles");
    return;
  }

  const latest = m1[m1.length - 1];
  const price = Number(latest.close);

  display("price", "XAUUSD: " + price.toFixed(2));
  display("market", "Live XAUUSD data received");

  const sweep = detectSweep(m1);
  const fvg = detectFVG(m1);
  const m5Sweep = detectSweep(m5);
  const m5Fvg = detectFVG(m5);

  display("sweep", sweep || "No liquidity sweep detected");
  display("fvg", fvg || "No fair value gap detected");

  const recentHigh = Math.max(
    ...m1.slice(-10, -1).map(c => Number(c.high))
  );

  const recentLow = Math.min(
    ...m1.slice(-10, -1).map(c => Number(c.low))
  );

  if (price >= recentHigh * 0.9995) {
    display(
      "warning",
      "Early warning: price approaching recent high",
      "warning"
    );
  } else if (price <= recentLow * 1.0005) {
    display(
      "warning",
      "Early warning: price approaching recent low",
      "warning"
    );
  } else {
    display(
      "warning",
      "Monitoring for liquidity opportunities",
      "warning"
    );
  }

  if (
    sweep &&
    fvg === sweep &&
    m5Sweep === sweep &&
    m5Fvg === sweep
  ) {
    display("signal", sweep + " SETUP", sweep.toLowerCase());

    display(
      "reason",
      "M1 and M5 sweep and FVG agree. Wait for further confirmation."
    );
  } else {
    display("signal", "NO CONFIRMED SIGNAL");
    display("reason", "Waiting for matching M1 and M5 conditions");
  }

  display("engine", "Connected - Gold analysis active");
}

connectDeriv();

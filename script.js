
// GOLD LIQUIDITY HUNTER
// Deriv public market data - SIGNALS ONLY
// No automatic trade execution

const APP_ID = 1089;
const SOCKET_URL =
  `wss://ws.derivws.com/websockets/v3?app_id=${APP_ID}`;

let SYMBOL = "frxXAUUSD";
let socket = null;

let candles = {
  60: [],
  300: []
};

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

function sendRequest(request) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    display("market", "Waiting for Deriv connection");
    return false;
  }

  socket.send(JSON.stringify(request));
  return true;
}

function connectDeriv() {
  clearTimeout(reconnectTimer);
  clearInterval(pingTimer);

  candleRequestsStarted = false;
  candles = { 60: [], 300: [] };

  display("market", "Connecting to Deriv...");
  display("engine", "Waiting for market connection");
  display("price", "Waiting for Gold prices");
  display("signal", "NO CONFIRMED SIGNAL");
  display("warning", "Waiting for market data");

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
      sendRequest({ ping: 1 });
    }, 30000);

    // Request available markets
    sendRequest({
      active_symbols: "brief",
      req_id: 1
    });
  };

  socket.onmessage = event => {
    let data;

    try {
      data = JSON.parse(event.data);
    } catch (error) {
      display("market", "Could not read Deriv response");
      return;
    }

    // Handle Deriv errors
    if (data.error) {
      display(
        "market",
        "DERIV ERROR: " + data.error.message
      );

      display(
        "engine",
        "Check Deriv market request"
      );

      return;
    }

    // Find available Gold symbols
    if (data.active_symbols) {
      const gold = data.active_symbols.filter(item => {
        const symbol = String(item.symbol || "").toLowerCase();
        const name = String(item.display_name || "").toLowerCase();

        return (
          symbol.includes("xauusd") ||
          name.includes("xauusd") ||
          name.includes("gold")
        );
      });

      if (gold.length === 0) {
        display(
          "market",
          "Connected, but no Gold/XAUUSD symbol was found"
        );

        display(
          "engine",
          "Waiting for an available Gold symbol"
        );

        return;
      }

      // Prefer the exact Deriv XAUUSD symbol
      const preferred =
        gold.find(item =>
          String(item.symbol).toLowerCase() === "frxxauusd"
        ) ||
        gold.find(item =>
          String(item.symbol).toLowerCase().includes("xauusd")
        ) ||
        gold[0];

      SYMBOL = preferred.symbol;

      if (!candleRequestsStarted) {
        candleRequestsStarted = true;
        candles = { 60: [], 300: [] };

        display(
          "market",
          "Gold found: " + SYMBOL + ". Loading M1/M5 candles..."
        );

        // Request M1 and M5 candle history
        [60, 300].forEach(granularity => {
          sendRequest({
            ticks_history: SYMBOL,
            style: "candles",
            granularity: granularity,
            count: 100,
            end: "latest",
            subscribe: 1,
            req_id: granularity
          });
        });
      }

      return;
    }

    // Initial candle history
    if (data.candles) {
      const interval = Number(
        data.echo_req?.granularity || data.req_id
      );

      if (candles[interval]) {
        candles[interval] = data.candles;
        analyseMarket();
      }

      return;
    }

    // Live candle updates from Deriv
    if (data.ohlc) {
      const interval = Number(
        data.echo_req?.granularity || data.req_id
      );

      if (!candles[interval]) return;

      const list = candles[interval];
      const updated = data.ohlc;

      const last = list[list.length - 1];

      if (
        last &&
        Number(last.epoch) === Number(updated.epoch)
      ) {
        list[list.length - 1] = updated;
      } else {
        list.push(updated);

        if (list.length > 150) {
          list.shift();
        }
      }

      analyseMarket();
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

  reconnectTimer = setTimeout(
    connectDeriv,
    reconnectDelay
  );

  reconnectDelay = Math.min(
    reconnectDelay * 2,
    60000
  );
}

// Detect liquidity sweeps
function detectSweep(data) {
  if (!data || data.length < 12) return null;

  const last = data[data.length - 1];
  const previous = data.slice(-11, -1);

  const high = Math.max(
    ...previous.map(c => Number(c.high))
  );

  const low = Math.min(
    ...previous.map(c => Number(c.low))
  );

  if (
    Number(last.high) > high &&
    Number(last.close) < high
  ) {
    return "SELL";
  }

  if (
    Number(last.low) < low &&
    Number(last.close) > low
  ) {
    return "BUY";
  }

  return null;
}

// Detect Fair Value Gaps
function detectFVG(data) {
  if (!data || data.length < 3) return null;

  const a = data[data.length - 3];
  const c = data[data.length - 1];

  if (Number(c.low) > Number(a.high)) {
    return "BUY";
  }

  if (Number(c.high) < Number(a.low)) {
    return "SELL";
  }

  return null;
}

// Analyse M1 and M5 market conditions
function analyseMarket() {
  const m1 = candles[60];
  const m5 = candles[300];

  if (m1.length < 12 || m5.length < 12) {
    display(
      "engine",
      "Connected - collecting M1 and M5 candles"
    );

    return;
  }

  const latest = m1[m1.length - 1];
  const price = Number(latest.close);

  if (!Number.isFinite(price)) {
    display("market", "Waiting for valid Gold prices");
    return;
  }

  display(
    "price",
    "XAUUSD: " + price.toFixed(2)
  );

  display("market", "Live XAUUSD data received");

  const sweep = detectSweep(m1);
  const fvg = detectFVG(m1);

  const m5Sweep = detectSweep(m5);
  const m5Fvg = detectFVG(m5);

  display(
    "sweep",
    sweep || "No liquidity sweep detected"
  );

  display(
    "fvg",
    fvg || "No fair value gap detected"
  );

  // Early warning levels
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

  // Confirmed signal requires M1 and M5 agreement
  if (
    sweep &&
    fvg === sweep &&
    m5Sweep === sweep &&
    m5Fvg === sweep
  ) {
    display(
      "signal",
      sweep + " SETUP",
      sweep.toLowerCase()
    );

    display(
      "reason",
      "M1 and M5 sweep and FVG agree. Wait for further confirmation."
    );
  } else {
    display(
      "signal",
      "NO CONFIRMED SIGNAL"
    );

    display(
      "reason",
      "Waiting for matching M1 and M5 conditions"
    );
  }

  display(
    "engine",
    "Connected - Gold analysis active"
  );
}

// Start the connection
connectDeriv();

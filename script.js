
const APP_ID = 1089;
const SYMBOL = "frxXAUUSD";
const SOCKET_URL = `wss://ws.derivws.com/websockets/v3?app_id=${APP_ID}`;

let socket;
let candles = { 60: [], 300: [] };
let connected = false;
let reconnectTimer;

const el = id => document.getElementById(id);

function display(id, message, className = "") {
  const node = el(id);
  if (!node) return;
  node.textContent = message;
  node.className = className;
}

function connectDeriv() {
  clearTimeout(reconnectTimer);
  display("market", "Connecting to Deriv price feed...");

  socket = new WebSocket(SOCKET_URL);

  socket.onopen = () => {
    connected = true;
    display("market", "Connected - loading XAUUSD candles");
    
socket.send(JSON.stringify({
    active_symbols: "brief",
    product_type: "basic"
}));
    [60, 300].forEach(granularity => {
      socket.send(JSON.stringify({
        ticks_history: SYMBOL,
        style: "candles",
        granularity,
        count: 100,
        end: "latest",
        subscribe: 1
      }));
    });
  };

  socket.onmessage = event => {
    const data = JSON.parse(event.data);
console.log("DERIV RESPONSE:", data);


  if (data.error) {
    display("market", "DERIV ERROR: " + data.error.message);
    display("engine", "Check Deriv symbol or connection");
    return;
    if (data.active_symbols) {
    const gold = data.active_symbols.filter(s =>
        s.symbol.includes("XAU") ||
        s.display_name.toLowerCase().includes("gold")
    );

    display("market", "Gold symbols found: " +
        gold.map(s => s.symbol).join(", "));
    }
}  if (data.candles) {
      const interval = Number(data.echo_req.granularity);
      if (candles[interval]) {
        candles[interval] = data.candles;
        analyseMarket();
      }
    }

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
    display("market", "Connection problem - reconnecting");
    socket.close();
  };

  socket.onclose = (event) => {
    connected = false;

    display(
        "market",
        "Disconnected. Code: " + event.code +
        " Reason: " + (event.reason || "Not provided")
    );

    reconnectTimer = setTimeout(connectDeriv, 10000);
};


function detectSweep(data) {
  if (data.length < 12) return null;

  const last = data[data.length - 1];
  const previous = data.slice(-11, -1);

  const high = Math.max(...previous.map(c => Number(c.high)));
  const low = Math.min(...previous.map(c => Number(c.low)));

  if (Number(last.high) > high && Number(last.close) < high) {
    return "SELL";
  }

  if (Number(last.low) < low && Number(last.close) > low) {
    return "BUY";
  }

  return null;
}

function detectFVG(data) {
  if (data.length < 3) return null;

  const a = data[data.length - 3];
  const c = data[data.length - 1];

  if (Number(c.low) > Number(a.high)) return "BUY";
  if (Number(c.high) < Number(a.low)) return "SELL";

  return null;
}

function analyseMarket() {
  const m1 = candles[60];
  const m5 = candles[300];

  if (m1.length < 12 || m5.length < 12) {
    display("engine", "Connected - collecting candle data");
    return;
  }

  const latest = m1[m1.length - 1];
  const price = Number(latest.close);

  display("price", "XAUUSD: " + price.toFixed(2));
  display("market", "Live XAUUSD market data received");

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
    display("warning", "Early warning: price approaching recent high", "warning");
  } else if (price <= recentLow * 1.0005) {
    display("warning", "Early warning: price approaching recent low", "warning");
  } else {
    display("warning", "Monitoring for liquidity opportunities", "warning");
  }

  if (sweep && fvg === sweep && m5Sweep === sweep && m5Fvg === sweep) {
    display("signal", sweep + " SETUP", sweep.toLowerCase());
    display("reason", "M1 and M5 sweep and FVG agree. Wait for further confirmation.");
  } else {
    display("signal", "NO CONFIRMED SIGNAL");
    display("reason", "Waiting for matching M1 and M5 conditions");
  }

  display("engine", "Connected - XAUUSD candle analysis active");
}

connectDeriv();

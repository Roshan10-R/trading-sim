/**
 * modules/broker/alpaca.ts
 * ─────────────────────────────────────────────────────────────────
 * Alpaca Broker API Integration (Paper Trading)
 *
 * Uses Alpaca's paper trading endpoint — no real money.
 * Latency is acceptable for testing purposes.
 *
 * Paper trading URL: https://paper-api.alpaca.markets
 * API docs: https://docs.alpaca.markets/reference/getallorders
 *
 * Supported operations:
 *  - Submit market orders (from pattern/signal)
 *  - Get account info and positions
 *  - Get order status
 *  - List open positions
 *  - Close position
 *
 * Drop into: backend/src/modules/broker/alpaca.ts
 * ─────────────────────────────────────────────────────────────────
 */

import https from 'https';
import { v4 as uuidv4 } from 'uuid';

const BASE_URL = process.env.ALPACA_BASE_URL ?? 'https://paper-api.alpaca.markets';
const API_KEY  = process.env.ALPACA_API_KEY  ?? '';
const SEC_KEY  = process.env.ALPACA_SECRET_KEY ?? '';

// ─── HTTP helpers ─────────────────────────────────────────────────
function alpacaRequest(
  method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
  path:   string,
  body?:  object,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const url     = new URL(path, BASE_URL);
    const payload = body ? JSON.stringify(body) : undefined;

    const options: https.RequestOptions = {
      hostname: url.hostname,
      path:     url.pathname + url.search,
      method,
      headers: {
        'APCA-API-KEY-ID':     API_KEY,
        'APCA-API-SECRET-KEY': SEC_KEY,
        'Content-Type':        'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`Alpaca API ${res.statusCode}: ${data}`));
          return;
        }
        try   { resolve(data ? JSON.parse(data) : {}); }
        catch { reject(new Error(`Alpaca: invalid JSON — ${data.slice(0, 200)}`)); }
      });
    });

    req.on('error', reject);
    req.setTimeout(20000, () => { req.destroy(); reject(new Error('Alpaca request timed out')); });
    if (payload) req.write(payload);
    req.end();
  });
}

// ─── Types ────────────────────────────────────────────────────────
export interface AlpacaAccount {
  id:              string;
  status:          string;
  currency:        string;
  cash:            string;
  portfolio_value: string;
  buying_power:    string;
  equity:          string;
  last_equity:     string;
  daytrade_count:  number;
  pattern_day_trader: boolean;
}

export interface AlpacaOrder {
  id:            string;
  client_order_id: string;
  symbol:        string;
  side:          'buy' | 'sell';
  qty:           string;
  type:          string;
  status:        string;
  filled_qty:    string;
  filled_avg_price: string | null;
  created_at:    string;
  updated_at:    string;
  submitted_at:  string;
  filled_at:     string | null;
}

export interface AlpacaPosition {
  asset_id:          string;
  symbol:            string;
  qty:               string;
  side:              string;
  market_value:      string;
  avg_entry_price:   string;
  unrealized_pl:     string;
  unrealized_plpc:   string;
  current_price:     string;
}

export interface BrokerOrderRequest {
  symbol:       string;
  side:         'buy' | 'sell';
  qty:          number;
  orderType?:   'market' | 'limit';
  limitPrice?:  number;
  strategyId?:  string;
  patternId?:   string;
  regime?:      string;
  confidence?:  number;
  source?:      string;
}

export interface BrokerOrderResult {
  id:            string;
  brokerOrderId: string;
  symbol:        string;
  side:          'buy' | 'sell';
  qty:           number;
  orderType:     string;
  status:        string;
  filledPrice:   number | null;
  filledQty:     number | null;
  submittedAt:   string;
  error:         string | null;
}

// ─── Account operations ───────────────────────────────────────────

export async function getAccount(): Promise<AlpacaAccount> {
  if (!API_KEY || !SEC_KEY) {
    throw new Error('ALPACA_API_KEY and ALPACA_SECRET_KEY must be set in .env');
  }
  return alpacaRequest('GET', '/v2/account');
}

export async function getPositions(): Promise<AlpacaPosition[]> {
  return alpacaRequest('GET', '/v2/positions');
}

export async function getPosition(symbol: string): Promise<AlpacaPosition | null> {
  try {
    return await alpacaRequest('GET', `/v2/positions/${symbol}`);
  } catch {
    return null; // no position for this symbol
  }
}

// ─── Order operations ─────────────────────────────────────────────

/**
 * submitOrder
 * Submits a market order to Alpaca paper trading.
 * Returns a BrokerOrderResult with the order status.
 */
export async function submitOrder(req: BrokerOrderRequest): Promise<BrokerOrderResult> {
  const clientOrderId = `regime-${uuidv4().slice(0, 8)}`;

  const orderBody: any = {
    symbol:          req.symbol,
    qty:             req.qty.toString(),
    side:            req.side,
    type:            req.orderType ?? 'market',
    time_in_force:   'day',
    client_order_id: clientOrderId,
  };

  if (req.orderType === 'limit' && req.limitPrice) {
    orderBody.limit_price = req.limitPrice.toFixed(2);
  }

  try {
    const order: AlpacaOrder = await alpacaRequest('POST', '/v2/orders', orderBody);

    console.log(`[Broker] Order submitted: ${req.side.toUpperCase()} ${req.qty} ${req.symbol} → ${order.status}`);

    return {
      id:            uuidv4(),
      brokerOrderId: order.id,
      symbol:        req.symbol,
      side:          req.side,
      qty:           req.qty,
      orderType:     req.orderType ?? 'market',
      status:        order.status,
      filledPrice:   order.filled_avg_price ? parseFloat(order.filled_avg_price) : null,
      filledQty:     order.filled_qty ? parseFloat(order.filled_qty) : null,
      submittedAt:   order.submitted_at,
      error:         null,
    };
  } catch (err: any) {
    console.error(`[Broker] Order failed: ${err.message}`);
    return {
      id:            uuidv4(),
      brokerOrderId: '',
      symbol:        req.symbol,
      side:          req.side,
      qty:           req.qty,
      orderType:     req.orderType ?? 'market',
      status:        'failed',
      filledPrice:   null,
      filledQty:     null,
      submittedAt:   new Date().toISOString(),
      error:         err.message,
    };
  }
}

/**
 * getOrder
 * Get current status of a previously submitted order.
 */
export async function getOrder(brokerOrderId: string): Promise<AlpacaOrder> {
  return alpacaRequest('GET', `/v2/orders/${brokerOrderId}`);
}

/**
 * cancelOrder
 */
export async function cancelOrder(brokerOrderId: string): Promise<void> {
  await alpacaRequest('DELETE', `/v2/orders/${brokerOrderId}`);
}

/**
 * closePosition
 * Liquidate entire position for a symbol.
 */
export async function closePosition(symbol: string): Promise<any> {
  return alpacaRequest('DELETE', `/v2/positions/${symbol}`);
}

/**
 * getOrders
 * List recent orders filtered by status.
 */
export async function getOrders(
  status: 'open' | 'closed' | 'all' = 'all',
  limit: number = 50
): Promise<AlpacaOrder[]> {
  return alpacaRequest('GET', `/v2/orders?status=${status}&limit=${limit}&direction=desc`);
}

/**
 * checkConnectivity
 * Quick ping to verify API credentials work.
 */
export async function checkConnectivity(): Promise<{ ok: boolean; message: string; account?: AlpacaAccount }> {
  if (!API_KEY || !SEC_KEY) {
    return { ok: false, message: 'ALPACA_API_KEY or ALPACA_SECRET_KEY not set in .env' };
  }
  try {
    const account = await getAccount();
    return {
      ok:      true,
      message: `Connected. Paper portfolio value: $${parseFloat(account.portfolio_value).toLocaleString()}`,
      account,
    };
  } catch (err: any) {
    return { ok: false, message: err.message };
  }
}

/**
 * computeOrderSize
 * Given capital, risk %, and current price — compute qty to order.
 * Uses fixed fractional position sizing from strategy riskConfig.
 */
export function computeOrderSize(
  availableCapital: number,
  positionSizePct:  number,
  currentPrice:     number,
): number {
  const dollarAmount = availableCapital * (positionSizePct / 100);
  return Math.max(1, Math.floor(dollarAmount / currentPrice));
}

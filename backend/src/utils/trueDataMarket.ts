/**
 * utils/trueDataMarket.ts
 * TrueData API for Indian markets (NSE/BSE)
 * Drop into: backend/src/utils/trueDataMarket.ts
 */

import https from 'https';
import { OHLCV } from './marketData';
import {
  getCachedBarCount, getCachedPriceData, storePriceData
} from '../db/repositories/priceRepository';

const TD_HOST = 'api.truedata.in';
let _token: string | null = null;
let _tokenExpiry: number  = 0;

async function httpsPost(path: string, body: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const options = {
      hostname: TD_HOST, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('TrueData: invalid JSON')); } });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('TrueData timeout')); });
    req.write(payload); req.end();
  });
}

async function httpsGetTD(path: string, token: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: TD_HOST, path, method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('TrueData: invalid JSON')); } });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('TrueData timeout')); });
    req.end();
  });
}

async function getToken(): Promise<string> {
  if (_token && Date.now() < _tokenExpiry) return _token;
  const username = process.env.TRUEDATA_USERNAME;
  const password = process.env.TRUEDATA_PASSWORD;
  if (!username || !password) throw new Error('TRUEDATA_USERNAME and TRUEDATA_PASSWORD must be set in .env');
  const res = await httpsPost('/auth/login', { username, password });
  if (!res.token) throw new Error(`TrueData auth failed: ${res.message || JSON.stringify(res)}`);
  _token = res.token;
  _tokenExpiry = Date.now() + 23 * 60 * 60 * 1000;
  return _token!;
}

async function fetchFromTrueData(symbol: string, startDate: string, endDate: string): Promise<OHLCV[]> {
  const token  = await getToken();
  const fromDT = startDate.split('-').reverse().join('-');
  const toDT   = endDate.split('-').reverse().join('-');
  const path   = `/markets/eod?symbol=${encodeURIComponent(symbol)}&from=${fromDT}&to=${toDT}&response=json`;
  const res    = await httpsGetTD(path, token);

  if (res.status === 'error' || res.Error) throw new Error(`TrueData error for ${symbol}: ${res.message || res.Error}`);

  const records: any[] = res.data ?? res.records ?? res.Records ?? [];
  if (records.length === 0) throw new Error(`TrueData returned 0 bars for ${symbol}`);

  return records.map((r: any) => {
    const dateParts = (r.Date || r.date || '').split('-');
    const isoDate   = dateParts.length === 3 ? `${dateParts[2]}-${dateParts[1]}-${dateParts[0]}` : r.Date;
    return {
      date:   isoDate,
      open:   parseFloat(r.Open   || r.open   || 0),
      high:   parseFloat(r.High   || r.high   || 0),
      low:    parseFloat(r.Low    || r.low    || 0),
      close:  parseFloat(r.Close  || r.close  || 0),
      volume: parseInt(r.Volume   || r.volume || 0),
    };
  }).filter(b => b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
}

export function normalizeIndianSymbol(input: string): string {
  const s = input.toUpperCase().trim();
  const MAP: Record<string, string> = {
    'NIFTY': 'NIFTY50', 'SENSEX': 'SENSEX', 'BANKNIFTY': 'BANKNIFTY'
  };
  return MAP[s] || s;
}

const INDIAN_TICKERS = new Set([
  'RELIANCE','TCS','HDFCBANK','INFY','HINDUNILVR','ICICIBANK',
  'SBIN','BAJFINANCE','KOTAKBANK','AXISBANK','WIPRO','HCLTECH',
  'MARUTI','TITAN','SUNPHARMA','TATAMOTORS','TATASTEEL','BHARTIARTL',
  'NIFTY50','BANKNIFTY','NIFTYIT','SENSEX','NIFTY',
]);

export function isIndianSymbol(symbol: string): boolean {
  const s = symbol.toUpperCase();
  if (s.endsWith('.NS') || s.endsWith('.BO')) return true;
  if (s.startsWith('NSE:') || s.startsWith('BSE:')) return true;
  return INDIAN_TICKERS.has(s);
}

export async function fetchIndianMarketData(
  symbol: string, startDate: string, endDate: string, forceRefresh = false
): Promise<OHLCV[]> {
  const normalised = normalizeIndianSymbol(symbol);
  const cacheKey   = `IN:${normalised}`;
  if (!forceRefresh) {
    const count = await getCachedBarCount(cacheKey, startDate, endDate);
    if (count > 0) return getCachedPriceData(cacheKey, startDate, endDate);
  }
  const bars = await fetchFromTrueData(normalised, startDate, endDate);
  await storePriceData(cacheKey, bars, 'truedata');
  return bars;
}

export const INDIAN_SYMBOL_GUIDE = {
  nifty50:  ['RELIANCE','TCS','HDFCBANK','INFY','HINDUNILVR','ICICIBANK','BAJFINANCE'],
  indices:  ['NIFTY50','BANKNIFTY','NIFTYIT','SENSEX'],
};

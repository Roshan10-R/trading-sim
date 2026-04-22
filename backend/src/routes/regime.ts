import { Router, Request, Response } from 'express';
import { detectRegimes } from '../modules/regime/detector';
import { smartFetch } from '../utils/marketDataRouter';
import { generatePriceSeries } from '../utils/marketData';

export const regimeRouter = Router();

regimeRouter.get('/detect', async (req: Request, res: Response) => {
  const {
    symbol    = 'SPY',
    startDate = '2022-01-01',
    endDate   = '2024-12-31',
    synthetic = 'false',
  } = req.query as any;

  try {
    let data: any[];
    let dataSource: string;

    if (synthetic === 'true') {
      const seed = symbol.split('').reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
      data       = generatePriceSeries(symbol, startDate, endDate, seed);
      dataSource = 'synthetic';
    } else {
      const result = await smartFetch(symbol, startDate, endDate);
      data         = result.data;
      dataSource   = result.source;
    }

    const segments  = detectRegimes(data, 20);
    const priceChart = data.filter((_: any, i: number) => i % 3 === 0)
      .map((d: any) => ({ date: d.date, close: d.close }));

    res.json({ segments, priceChart, totalBars: data.length, dataSource });
  } catch (err: any) {
    // Fallback to synthetic if real data fails
    const seed = symbol.split('').reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
    const data = generatePriceSeries(symbol, startDate, endDate, seed);
    const segments  = detectRegimes(data, 20);
    const priceChart = data.filter((_: any, i: number) => i % 3 === 0)
      .map((d: any) => ({ date: d.date, close: d.close }));
    res.json({ segments, priceChart, totalBars: data.length, dataSource: 'synthetic', warning: err.message });
  }
});

import { Router, Request, Response } from 'express';
import {
  getAllBacktests, getBacktestById,
  getBacktestsByStrategy, saveBacktest, getBacktestSummary,
} from '../db/repositories/backtestRepository';
import { getStrategyById } from '../db/repositories/strategyRepository';
import { saveManyPatterns } from '../db/repositories/patternRepository';
import { runBacktest } from '../modules/backtesting/engine';
import { BacktestConfig } from '../types';
import { clearMarketDataCache, getCacheStats, SYMBOL_GUIDE, normalizeSymbol } from '../utils/realMarketData';
import { isIndianSymbol, normalizeIndianSymbol, INDIAN_SYMBOL_GUIDE } from '../utils/trueDataMarket';

export const backtestRouter = Router();

backtestRouter.get('/', async (_req: Request, res: Response) => {
  try { res.json(await getAllBacktests()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.get('/meta/symbols', (_req: Request, res: Response) => {
  res.json({ global: SYMBOL_GUIDE, indian: INDIAN_SYMBOL_GUIDE });
});

backtestRouter.get('/meta/cache', async (_req: Request, res: Response) => {
  try { res.json(await getCacheStats()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.delete('/meta/cache', async (req: Request, res: Response) => {
  const { symbol } = req.query as { symbol?: string };
  try {
    await clearMarketDataCache(symbol);
    res.json({ success: true, message: symbol ? `Cache cleared for ${symbol}` : 'Full cache cleared' });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.get('/summary', async (_req: Request, res: Response) => {
  try { res.json(await getBacktestSummary()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.get('/strategy/:strategyId', async (req: Request, res: Response) => {
  try { res.json(await getBacktestsByStrategy(req.params.strategyId)); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const b = await getBacktestById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Backtest not found' });
    res.json(b);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

backtestRouter.post('/run', async (req: Request, res: Response) => {
  const config: BacktestConfig = req.body;
  if (!config.strategyId) return res.status(400).json({ error: 'strategyId required' });

  const strategy = await getStrategyById(config.strategyId);
  if (!strategy) return res.status(404).json({ error: 'Strategy not found' });

  // Normalize symbol by market
  const rawSymbol  = config.symbol ?? 'SPY';
  config.symbol    = isIndianSymbol(rawSymbol)
    ? normalizeIndianSymbol(rawSymbol)
    : normalizeSymbol(rawSymbol);

  config.slippageBps        = config.slippageBps        ?? 5;
  config.commissionBps      = config.commissionBps      ?? 10;
  config.initialCapital     = config.initialCapital     ?? 100000;
  config.walkForwardWindows = config.walkForwardWindows ?? 4;
  config.monteCarloRuns     = config.monteCarloRuns     ?? 100;
  config.startDate          = config.startDate          ?? '2020-01-01';
  config.endDate            = config.endDate            ?? '2024-12-31';

  try {
    const result = await runBacktest(config, strategy);
    await saveBacktest(result);
    if (result.patterns.length > 0) await saveManyPatterns(result.patterns);
    res.setHeader('X-Data-Source', (result as any).dataSource ?? 'unknown');
    res.status(201).json(result);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

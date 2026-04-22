import { Router, Request, Response } from 'express';
import { runWalkForward } from '../modules/walkforward/engine';
import { getStrategyById } from '../db/repositories/strategyRepository';
import { smartFetch } from '../utils/marketDataRouter';
import { query } from '../db/client';

export const walkforwardRouter = Router();

walkforwardRouter.post('/run', async (req: Request, res: Response) => {
  const {
    strategyId,
    symbol        = 'SPY',
    startDate     = '2020-01-01',
    endDate       = '2024-12-31',
    nWindows      = 4,
    initialCapital = 100000,
    slippageBps   = 5,
    commissionBps = 10,
  } = req.body;

  if (!strategyId) return res.status(400).json({ error: 'strategyId required' });

  try {
    const strategy = await getStrategyById(strategyId);
    if (!strategy) return res.status(404).json({ error: 'Strategy not found' });

    const { data, source } = await smartFetch(symbol, startDate, endDate);

    const result = await runWalkForward(
      strategy, symbol, data, startDate, endDate,
      source, nWindows, initialCapital, slippageBps, commissionBps,
    );

    await query(`
      INSERT INTO walkforward_results (
        id, strategy_id, symbol, n_windows, window_size_days,
        oos_sharpe, oos_win_rate, oos_max_drawdown, oos_total_return,
        in_sample_sharpe, overfitting_score, windows
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    `, [
      result.id, result.strategyId, result.symbol, result.nWindows,
      result.windowSizeDays, result.avgOosSharpe, result.avgOosWinRate,
      result.avgOosMaxDrawdown, result.avgOosTotalReturn,
      result.avgInSampleSharpe, result.overfittingScore,
      JSON.stringify(result.windows),
    ]);

    res.status(201).json(result);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

walkforwardRouter.get('/strategy/:strategyId', async (req: Request, res: Response) => {
  try {
    const rows = await query(
      `SELECT * FROM walkforward_results WHERE strategy_id = $1 ORDER BY created_at DESC`,
      [req.params.strategyId],
    );
    res.json(rows);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

walkforwardRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const rows = await query(`SELECT * FROM walkforward_results WHERE id = $1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

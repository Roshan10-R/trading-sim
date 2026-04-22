import { Router, Request, Response } from 'express';
import { runPortfolio, PortfolioConfig } from '../modules/portfolio/engine';
import { getStrategyById } from '../db/repositories/strategyRepository';
import { query } from '../db/client';
import { v4 as uuidv4 } from 'uuid';
import { Strategy } from '../types';

export const portfolioRouter = Router();

portfolioRouter.post('/run', async (req: Request, res: Response) => {
  const config: PortfolioConfig = req.body;

  if (!config.allocations || config.allocations.length === 0)
    return res.status(400).json({ error: 'allocations array required' });

  const totalWeight = config.allocations.reduce((s, a) => s + a.weight, 0);
  if (Math.abs(totalWeight - 1) > 0.01)
    return res.status(400).json({ error: `Weights must sum to 1. Got ${totalWeight.toFixed(3)}` });

  const strategyMap = new Map<string, Strategy>();
  for (const alloc of config.allocations) {
    if (!strategyMap.has(alloc.strategyId)) {
      const s = await getStrategyById(alloc.strategyId);
      if (!s) return res.status(404).json({ error: `Strategy ${alloc.strategyId} not found` });
      strategyMap.set(alloc.strategyId, s);
    }
  }

  config.initialCapital = config.initialCapital ?? 100000;
  config.slippageBps    = config.slippageBps    ?? 5;
  config.commissionBps  = config.commissionBps  ?? 10;
  config.rebalanceDays  = config.rebalanceDays  ?? 20;
  config.startDate      = config.startDate      ?? '2020-01-01';
  config.endDate        = config.endDate        ?? '2024-12-31';

  try {
    const result = await runPortfolio(config, strategyMap);

    await query(`
      INSERT INTO portfolio_runs (
        id, portfolio_id, start_date, end_date, initial_capital,
        final_capital, total_return, sharpe, max_drawdown,
        equity_curve, strategy_results, correlation_matrix, run_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    `, [
      result.id, uuidv4(),
      config.startDate, config.endDate, config.initialCapital,
      result.finalCapital, result.totalReturn, result.sharpe, result.maxDrawdown,
      JSON.stringify(result.equityCurve),
      JSON.stringify(result.strategyResults),
      JSON.stringify(result.correlationMatrix),
      result.runAt,
    ]);

    res.status(201).json(result);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

portfolioRouter.get('/runs', async (_req: Request, res: Response) => {
  try {
    const rows = await query(
      `SELECT id, start_date, end_date, initial_capital,
              final_capital, total_return, sharpe, max_drawdown, run_at
       FROM portfolio_runs ORDER BY run_at DESC LIMIT 50`,
    );
    res.json(rows);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

portfolioRouter.get('/runs/:id', async (req: Request, res: Response) => {
  try {
    const rows = await query(`SELECT * FROM portfolio_runs WHERE id = $1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

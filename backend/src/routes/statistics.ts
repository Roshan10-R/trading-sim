import { Router, Request, Response } from 'express';
import { getBacktestById, getBacktestSummary } from '../db/repositories/backtestRepository';

export const statisticsRouter = Router();

statisticsRouter.get('/summary', async (_req: Request, res: Response) => {
  try { res.json(await getBacktestSummary()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

statisticsRouter.get('/backtest/:id', async (req: Request, res: Response) => {
  try {
    const b = await getBacktestById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Backtest not found' });
    res.json(b.stats);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

statisticsRouter.get('/backtest/:id/monthly', async (req: Request, res: Response) => {
  try {
    const b = await getBacktestById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Backtest not found' });
    res.json(b.stats.monthlyReturns);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

statisticsRouter.get('/backtest/:id/rolling-sharpe', async (req: Request, res: Response) => {
  try {
    const b = await getBacktestById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Backtest not found' });
    res.json(b.stats.rollingSharpe);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

statisticsRouter.get('/backtest/:id/confidence-intervals', async (req: Request, res: Response) => {
  try {
    const b = await getBacktestById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Backtest not found' });
    res.json(b.stats.confidenceInterval);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

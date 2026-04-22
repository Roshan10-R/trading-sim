import { Router, Request, Response } from 'express';
import { getAllAlerts, saveAlert, acknowledgeAlert, getUnacknowledgedCount } from '../db/repositories/alertRepository';
import { getAllPatterns } from '../db/repositories/patternRepository';
import { generateAlerts } from '../modules/monitoring/alerts';
import { detectRegimes } from '../modules/regime/detector';
import { smartFetch } from '../utils/marketDataRouter';
import { generatePriceSeries } from '../utils/marketData';

export const monitoringRouter = Router();

monitoringRouter.get('/alerts', async (req: Request, res: Response) => {
  try {
    const { acknowledged } = req.query as any;
    const filter = acknowledged === 'true' ? true : acknowledged === 'false' ? false : undefined;
    res.json(await getAllAlerts(filter));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

monitoringRouter.get('/alerts/count', async (_req: Request, res: Response) => {
  try { res.json({ unacknowledged: await getUnacknowledgedCount() }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

monitoringRouter.post('/generate', async (_req: Request, res: Response) => {
  try {
    const patterns = await getAllPatterns();
    let currentRegime: any = 'consolidation';

    try {
      const end   = new Date().toISOString().split('T')[0];
      const start = new Date(Date.now() - 90 * 86400000).toISOString().split('T')[0];
      const { data } = await smartFetch('SPY', start, end);
      const segs = detectRegimes(data, 20);
      if (segs.length) currentRegime = segs[segs.length - 1].label;
    } catch {
      const data = generatePriceSeries('SPY', '2024-01-01', '2024-12-31', 42);
      const segs = detectRegimes(data, 20);
      if (segs.length) currentRegime = segs[segs.length - 1].label;
    }

    const alerts = generateAlerts(patterns, currentRegime);
    await Promise.all(alerts.map(saveAlert));
    res.json({ generated: alerts.length, currentRegime, alerts });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

monitoringRouter.patch('/alerts/:id/acknowledge', async (req: Request, res: Response) => {
  try {
    const ok = await acknowledgeAlert(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Alert not found' });
    res.json({ success: true });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

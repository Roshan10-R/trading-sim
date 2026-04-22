import { Router, Request, Response } from 'express';
import {
  checkConnectivity, getAccount, getPositions,
  submitOrder, getOrder, cancelOrder, closePosition,
  getOrders, computeOrderSize,
} from '../modules/broker/alpaca';
import { getPatternById } from '../db/repositories/patternRepository';
import { query } from '../db/client';
import { v4 as uuidv4 } from 'uuid';

export const brokerRouter = Router();

brokerRouter.get('/status', async (_req: Request, res: Response) => {
  res.json(await checkConnectivity());
});

brokerRouter.get('/account', async (_req: Request, res: Response) => {
  try { res.json(await getAccount()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.get('/positions', async (_req: Request, res: Response) => {
  try { res.json(await getPositions()); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.get('/orders', async (req: Request, res: Response) => {
  const { status = 'all', limit = 50 } = req.query as any;
  try { res.json(await getOrders(status, parseInt(limit))); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.get('/orders/local', async (_req: Request, res: Response) => {
  try {
    const rows = await query(`
      SELECT bo.*, s.name AS strategy_name
      FROM broker_orders bo
      LEFT JOIN strategies s ON s.id = bo.strategy_id
      ORDER BY bo.submitted_at DESC LIMIT 100
    `);
    res.json(rows);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.post('/orders', async (req: Request, res: Response) => {
  const { symbol, side, qty, orderType = 'market', limitPrice,
          strategyId, patternId, regime, confidence, source = 'manual' } = req.body;

  if (!symbol || !side || !qty)
    return res.status(400).json({ error: 'symbol, side, qty required' });
  if (!['buy', 'sell'].includes(side))
    return res.status(400).json({ error: 'side must be buy or sell' });

  try {
    const result = await submitOrder({ symbol, side, qty: parseFloat(qty), orderType, limitPrice,
      strategyId, patternId, regime, confidence, source });

    await query(`
      INSERT INTO broker_orders (
        id, pattern_id, strategy_id, broker_order_id, symbol, side,
        qty, order_type, status, filled_price, filled_qty,
        regime, confidence, source, broker, error_msg, submitted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
    `, [
      result.id, patternId || null, strategyId || null,
      result.brokerOrderId, result.symbol, result.side,
      result.qty, result.orderType, result.status,
      result.filledPrice, result.filledQty,
      regime || null, confidence || null,
      source, 'alpaca', result.error || null, result.submittedAt,
    ]);

    res.status(201).json(result);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.post('/orders/from-pattern', async (req: Request, res: Response) => {
  const { patternId, side = 'buy' } = req.body;
  if (!patternId) return res.status(400).json({ error: 'patternId required' });

  try {
    const pattern = await getPatternById(patternId);
    if (!pattern) return res.status(404).json({ error: 'Pattern not found' });
    if (pattern.edgeState !== 'validated')
      return res.status(400).json({ error: `Only validated patterns can be traded. State: ${pattern.edgeState}` });

    const account  = await getAccount();
    const equity   = parseFloat(account.equity);
    const qty      = computeOrderSize(equity, 5, 100); // 5% position, placeholder price

    const result = await submitOrder({
      symbol: pattern.asset, side: side as 'buy' | 'sell', qty,
      patternId, regime: pattern.regime, confidence: pattern.winRate / 100,
      source: 'pattern_signal',
    });

    await query(`
      INSERT INTO broker_orders (
        id, pattern_id, broker_order_id, symbol, side,
        qty, order_type, status, regime, confidence, source, broker, error_msg, submitted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    `, [
      result.id, patternId, result.brokerOrderId,
      result.symbol, result.side, result.qty, result.orderType,
      result.status, pattern.regime, pattern.winRate / 100,
      'pattern_signal', 'alpaca', result.error || null, result.submittedAt,
    ]);

    res.status(201).json({ order: result, pattern: { name: pattern.name, edgeState: pattern.edgeState, winRate: pattern.winRate } });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.delete('/orders/:id', async (req: Request, res: Response) => {
  try {
    await cancelOrder(req.params.id);
    await query(`UPDATE broker_orders SET status=$1 WHERE broker_order_id=$2`, ['cancelled', req.params.id]);
    res.json({ success: true });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

brokerRouter.delete('/positions/:symbol', async (req: Request, res: Response) => {
  try { res.json({ success: true, result: await closePosition(req.params.symbol) }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

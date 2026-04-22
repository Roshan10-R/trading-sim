import { Router, Request, Response } from 'express';
import { getAllPatterns, getPatternById, findSimilarPatterns } from '../db/repositories/patternRepository';

export const patternRouter = Router();

patternRouter.get('/', async (req: Request, res: Response) => {
  const { regime, edgeState, asset } = req.query as any;
  try {
    res.json(await getAllPatterns({
      regime:    regime    || undefined,
      edgeState: edgeState || undefined,
      asset:     asset     || undefined,
    }));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

patternRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const p = await getPatternById(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pattern not found' });
    res.json(p);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

patternRouter.get('/:id/similar', async (req: Request, res: Response) => {
  try {
    const q = await getPatternById(req.params.id);
    if (!q) return res.status(404).json({ error: 'Pattern not found' });
    res.json(await findSimilarPatterns(q.vector, q.id, 5));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

import { Router, Request, Response } from 'express';
import {
  getAllStrategies, getStrategyById,
  saveStrategy, updateStrategy, deleteStrategy,
} from '../db/repositories/strategyRepository';
import { createStrategy, validateStrategy, PRESET_STRATEGIES } from '../modules/strategy/engine';

export const strategyRouter = Router();

// Seed presets once on first GET if table is empty
async function seedIfEmpty() {
  const existing = await getAllStrategies();
  if (existing.length > 0) return;
  for (const preset of PRESET_STRATEGIES) {
    await saveStrategy(createStrategy(preset));
  }
}

strategyRouter.get('/', async (_req: Request, res: Response) => {
  try {
    await seedIfEmpty();
    res.json(await getAllStrategies());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

strategyRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const s = await getStrategyById(req.params.id);
    if (!s) return res.status(404).json({ error: 'Strategy not found' });
    res.json(s);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

strategyRouter.post('/', async (req: Request, res: Response) => {
  const errors = validateStrategy(req.body);
  if (errors.length > 0) return res.status(400).json({ errors });
  try {
    const strategy = createStrategy(req.body);
    res.status(201).json(await saveStrategy(strategy));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

strategyRouter.put('/:id', async (req: Request, res: Response) => {
  const errors = validateStrategy(req.body);
  if (errors.length > 0) return res.status(400).json({ errors });
  try {
    const updated = await updateStrategy(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Strategy not found' });
    res.json(updated);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

strategyRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const deleted = await deleteStrategy(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Strategy not found' });
    res.json({ success: true });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

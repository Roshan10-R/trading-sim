import { Router, Request, Response } from 'express';
import { fitHMM } from '../modules/hmm/detector';
import { smartFetch } from '../utils/marketDataRouter';
import { query } from '../db/client';

export const hmmRouter = Router();

hmmRouter.post('/fit', async (req: Request, res: Response) => {
  const {
    symbol    = 'SPY',
    startDate = '2020-01-01',
    endDate   = '2024-12-31',
    nStates   = 4,
  } = req.body;

  if (nStates < 2 || nStates > 8)
    return res.status(400).json({ error: 'nStates must be between 2 and 8' });

  try {
    const { data, source } = await smartFetch(symbol, startDate, endDate);
    if (data.length < 60)
      return res.status(400).json({ error: `Need ≥ 60 bars. Got ${data.length}` });

    console.log(`[HMM] Fitting ${nStates}-state model on ${symbol} (${data.length} bars)...`);
    const result = fitHMM(data, nStates);

    const priceChart   = data.filter((_, i) => i % 3 === 0).map(d => ({ date: d.date, close: d.close }));
    const sampledLabels = result.regimeLabels.filter((_, i) => i % 3 === 0);
    const sampledProbs  = result.probSequence.filter((_, i) => i % 3 === 0);

    await query(`
      INSERT INTO hmm_models (
        symbol, n_states, lookback_days, trained_on_end,
        transition_matrix, emission_params, state_labels, log_likelihood, aic
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (symbol, n_states) DO UPDATE SET
        lookback_days     = EXCLUDED.lookback_days,
        trained_on_end    = EXCLUDED.trained_on_end,
        transition_matrix = EXCLUDED.transition_matrix,
        emission_params   = EXCLUDED.emission_params,
        state_labels      = EXCLUDED.state_labels,
        log_likelihood    = EXCLUDED.log_likelihood,
        aic               = EXCLUDED.aic,
        trained_at        = NOW()
    `, [
      symbol, nStates, data.length, endDate,
      JSON.stringify(result.model.transitionMatrix),
      JSON.stringify(result.model.states.map((s: any) => ({ mean: s.mean, variance: s.variance }))),
      JSON.stringify(result.model.states.map((s: any) => s.label)),
      result.model.logLikelihood,
      result.model.aic,
    ]);

    res.json({
      symbol, dataSource: source, nStates, totalBars: data.length,
      model: {
        logLikelihood:    result.model.logLikelihood,
        aic:              result.model.aic,
        states:           result.model.states,
        transitionMatrix: result.model.transitionMatrix,
      },
      segments:     result.segments,
      priceChart,
      regimeLabels: sampledLabels,
      probSequence: sampledProbs,
    });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

hmmRouter.get('/models', async (_req: Request, res: Response) => {
  try {
    res.json(await query(
      `SELECT symbol, n_states, log_likelihood, aic,
              state_labels, trained_on_end, trained_at
       FROM hmm_models ORDER BY trained_at DESC`,
    ));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

hmmRouter.get('/models/:symbol', async (req: Request, res: Response) => {
  try {
    const rows = await query(
      `SELECT * FROM hmm_models WHERE symbol = $1 ORDER BY trained_at DESC LIMIT 1`,
      [req.params.symbol.toUpperCase()],
    );
    if (!rows.length) return res.status(404).json({ error: 'No HMM model found for this symbol' });
    res.json(rows[0]);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

/**
 * modules/hmm/detector.ts
 * ─────────────────────────────────────────────────────────────────
 * Hidden Markov Model Regime Detector
 *
 * Theory:
 * Instead of hard threshold rules (vol > 30% = high_vol), HMM
 * models the market as a sequence of hidden states. Each state
 * has a Gaussian emission distribution (mean return, variance).
 * The Baum-Welch algorithm learns these parameters from data.
 * The Viterbi algorithm then finds the most likely state sequence.
 *
 * We use log-returns as observations, fitting a Gaussian HMM
 * with N states (default 4 — bull, bear, high-vol, low-vol).
 *
 * Outputs:
 * - Hard state labels per bar (Viterbi path)
 * - Soft state probabilities per bar (forward-backward)
 * - Transition matrix (prob of regime switching)
 * - Regime labels auto-assigned by state mean return + variance
 *
 * Drop into: backend/src/modules/hmm/detector.ts
 * ─────────────────────────────────────────────────────────────────
 */

import { OHLCV } from '../../utils/marketData';
import { RegimeLabel } from '../../types';

export interface HMMState {
  mean:     number;   // mean log-return
  variance: number;   // variance of log-returns
  label:    RegimeLabel;
}

export interface HMMModel {
  nStates:          number;
  states:           HMMState[];
  transitionMatrix: number[][];   // A[i][j] = P(state j | state i)
  initialProbs:     number[];
  logLikelihood:    number;
  aic:              number;
}

export interface HMMResult {
  model:          HMMModel;
  stateSequence:  number[];          // hard labels per bar
  probSequence:   number[][];        // soft probs [bar][state]
  regimeLabels:   RegimeLabel[];     // mapped human-readable label per bar
  segments:       { startDate:string; endDate:string; label:RegimeLabel; confidence:number; stateIndex:number }[];
}

// ─── Math helpers ─────────────────────────────────────────────────

function gaussianLogPdf(x: number, mean: number, variance: number): number {
  if (variance <= 0) return -Infinity;
  return -0.5 * Math.log(2 * Math.PI * variance) - ((x - mean) ** 2) / (2 * variance);
}

function logSumExp(arr: number[]): number {
  const max = Math.max(...arr);
  if (!isFinite(max)) return -Infinity;
  return max + Math.log(arr.reduce((s, v) => s + Math.exp(v - max), 0));
}

function computeLogReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    out.push(Math.log(closes[i] / closes[i-1]));
  }
  return out;
}

// ─── K-means initialisation ───────────────────────────────────────
function kmeansInit(data: number[], k: number): { mean:number; variance:number }[] {
  const sorted = [...data].sort((a,b) => a-b);
  const chunk  = Math.floor(sorted.length / k);
  return Array.from({ length: k }, (_, i) => {
    const slice = sorted.slice(i * chunk, (i+1) * chunk);
    const mean  = slice.reduce((a,b) => a+b, 0) / slice.length;
    const vari  = slice.reduce((a,b) => a+(b-mean)**2, 0) / slice.length;
    return { mean, variance: Math.max(vari, 1e-6) };
  });
}

// ─── Forward algorithm ────────────────────────────────────────────
function forward(
  obs: number[], states: HMMState[],
  A: number[][], pi: number[]
): { alpha: number[][]; logLikelihood: number } {
  const T = obs.length, K = states.length;
  const alpha: number[][] = Array.from({ length: T }, () => new Array(K).fill(-Infinity));

  // Initialise
  for (let j = 0; j < K; j++) {
    alpha[0][j] = Math.log(pi[j] + 1e-300) + gaussianLogPdf(obs[0], states[j].mean, states[j].variance);
  }

  // Recurse
  for (let t = 1; t < T; t++) {
    for (let j = 0; j < K; j++) {
      const logEmit = gaussianLogPdf(obs[t], states[j].mean, states[j].variance);
      const sums    = alpha[t-1].map((a, i) => a + Math.log(A[i][j] + 1e-300));
      alpha[t][j]   = logSumExp(sums) + logEmit;
    }
  }

  const logLikelihood = logSumExp(alpha[T-1]);
  return { alpha, logLikelihood };
}

// ─── Backward algorithm ───────────────────────────────────────────
function backward(
  obs: number[], states: HMMState[], A: number[][]
): number[][] {
  const T = obs.length, K = states.length;
  const beta: number[][] = Array.from({ length: T }, () => new Array(K).fill(0));

  // Initialise: log(1) = 0
  for (let j = 0; j < K; j++) beta[T-1][j] = 0;

  // Recurse
  for (let t = T - 2; t >= 0; t--) {
    for (let i = 0; i < K; i++) {
      const terms = Array.from({ length: K }, (_, j) =>
        Math.log(A[i][j] + 1e-300) +
        gaussianLogPdf(obs[t+1], states[j].mean, states[j].variance) +
        beta[t+1][j]
      );
      beta[t][i] = logSumExp(terms);
    }
  }
  return beta;
}

// ─── Viterbi algorithm ────────────────────────────────────────────
function viterbi(
  obs: number[], states: HMMState[],
  A: number[][], pi: number[]
): number[] {
  const T = obs.length, K = states.length;
  const delta: number[][] = Array.from({ length: T }, () => new Array(K).fill(-Infinity));
  const psi:   number[][] = Array.from({ length: T }, () => new Array(K).fill(0));

  for (let j = 0; j < K; j++) {
    delta[0][j] = Math.log(pi[j] + 1e-300) + gaussianLogPdf(obs[0], states[j].mean, states[j].variance);
  }

  for (let t = 1; t < T; t++) {
    for (let j = 0; j < K; j++) {
      let best = -Infinity, bestState = 0;
      for (let i = 0; i < K; i++) {
        const v = delta[t-1][i] + Math.log(A[i][j] + 1e-300);
        if (v > best) { best = v; bestState = i; }
      }
      delta[t][j] = best + gaussianLogPdf(obs[t], states[j].mean, states[j].variance);
      psi[t][j]   = bestState;
    }
  }

  // Backtrack
  const path = new Array(T).fill(0);
  path[T-1]  = delta[T-1].indexOf(Math.max(...delta[T-1]));
  for (let t = T - 2; t >= 0; t--) path[t] = psi[t+1][path[t+1]];
  return path;
}

// ─── Baum-Welch EM ────────────────────────────────────────────────
function baumWelch(
  obs: number[],
  nStates: number,
  maxIter: number = 50,
  tol: number = 1e-4,
): { states: HMMState[]; A: number[][]; pi: number[]; logLikelihood: number } {
  const K    = nStates;
  const init = kmeansInit(obs, K);

  let states: HMMState[] = init.map(s => ({
    mean: s.mean, variance: s.variance, label: 'consolidation' as RegimeLabel
  }));

  // Uniform transition matrix with small self-loop bias
  let A  = Array.from({ length: K }, (_, i) =>
    Array.from({ length: K }, (_, j) =>
      i === j ? 0.7 + 0.3 / K : 0.3 / (K - 1)
    )
  );
  let pi = new Array(K).fill(1 / K);
  let prevLL = -Infinity;

  for (let iter = 0; iter < maxIter; iter++) {
    const { alpha, logLikelihood } = forward(obs, states, A, pi);
    const beta = backward(obs, states, A);
    const T    = obs.length;

    // Compute gamma (state posterior) and xi (transition posterior)
    const gamma: number[][] = Array.from({ length: T }, () => new Array(K).fill(0));
    const xi: number[][][] = Array.from({ length: T-1 }, () =>
      Array.from({ length: K }, () => new Array(K).fill(-Infinity))
    );

    for (let t = 0; t < T; t++) {
      const denom = logSumExp(alpha[t].map((a, j) => a + beta[t][j]));
      for (let j = 0; j < K; j++) {
        gamma[t][j] = Math.exp(alpha[t][j] + beta[t][j] - denom);
      }
    }

    for (let t = 0; t < T - 1; t++) {
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          xi[t][i][j] = alpha[t][i] +
            Math.log(A[i][j] + 1e-300) +
            gaussianLogPdf(obs[t+1], states[j].mean, states[j].variance) +
            beta[t+1][j] - logLikelihood;
        }
      }
    }

    // M-step: update pi
    pi = gamma[0].map(g => Math.max(g, 1e-6));
    const piSum = pi.reduce((a,b) => a+b, 0);
    pi = pi.map(p => p / piSum);

    // M-step: update A
    for (let i = 0; i < K; i++) {
      const rowSum = logSumExp(xi.map(xit => logSumExp(xit[i])));
      for (let j = 0; j < K; j++) {
        A[i][j] = Math.max(Math.exp(logSumExp(xi.map(xit => xit[i][j])) - rowSum), 1e-6);
      }
      const aSum = A[i].reduce((a,b) => a+b, 0);
      A[i] = A[i].map(a => a / aSum);
    }

    // M-step: update emission params
    for (let j = 0; j < K; j++) {
      const gSum = gamma.reduce((s, g) => s + g[j], 0);
      if (gSum < 1e-10) continue;
      const newMean = gamma.reduce((s, g, t) => s + g[j] * obs[t], 0) / gSum;
      const newVar  = gamma.reduce((s, g, t) => s + g[j] * (obs[t] - newMean)**2, 0) / gSum;
      states[j] = { ...states[j], mean: newMean, variance: Math.max(newVar, 1e-6) };
    }

    if (Math.abs(logLikelihood - prevLL) < tol) break;
    prevLL = logLikelihood;
  }

  return { states, A, pi, logLikelihood: prevLL };
}

// ─── State → regime label mapper ─────────────────────────────────
function assignRegimeLabels(states: HMMState[]): RegimeLabel[] {
  // Sort states by mean return to assign labels
  const indexed = states.map((s, i) => ({ ...s, i }));
  const byMean  = [...indexed].sort((a, b) => b.mean - a.mean);
  const byVar   = [...indexed].sort((a, b) => b.variance - a.variance);

  const labels = new Array<RegimeLabel>(states.length).fill('consolidation');

  // Highest mean return = trending bull
  labels[byMean[0].i] = 'trending_bull';
  // Lowest mean return = trending bear
  labels[byMean[byMean.length-1].i] = 'trending_bear';
  // Highest variance = high volatility (if not already assigned)
  if (!labels[byVar[0].i] || labels[byVar[0].i] === 'consolidation') {
    labels[byVar[0].i] = 'high_volatility';
  }
  // Lowest variance = low volatility
  if (!labels[byVar[byVar.length-1].i] || labels[byVar[byVar.length-1].i] === 'consolidation') {
    labels[byVar[byVar.length-1].i] = 'low_volatility';
  }

  return labels;
}

// ─── Build regime segments from state sequence ────────────────────
function buildSegments(
  dates: string[],
  stateSeq: number[],
  probSeq: number[][],
  stateLabels: RegimeLabel[]
): HMMResult['segments'] {
  const segs: HMMResult['segments'] = [];
  if (stateSeq.length === 0) return segs;

  let curState = stateSeq[0], startIdx = 0;
  for (let i = 1; i <= stateSeq.length; i++) {
    if (i === stateSeq.length || stateSeq[i] !== curState) {
      const endIdx    = i - 1;
      const avgConf   = probSeq.slice(startIdx, i)
        .reduce((s, p) => s + p[curState], 0) / (i - startIdx);
      segs.push({
        startDate:  dates[startIdx],
        endDate:    dates[endIdx],
        label:      stateLabels[curState],
        confidence: parseFloat(avgConf.toFixed(3)),
        stateIndex: curState,
      });
      curState  = stateSeq[i] ?? -1;
      startIdx  = i;
    }
  }
  return segs;
}

// ─── Main exported function ───────────────────────────────────────
export function fitHMM(data: OHLCV[], nStates: number = 4): HMMResult {
  const closes    = data.map(d => d.close);
  const logRets   = computeLogReturns(closes);
  const dates     = data.slice(1).map(d => d.date); // one less than closes

  // Fit HMM
  const { states, A, pi, logLikelihood } = baumWelch(logRets, nStates);

  // Assign human-readable labels
  const regimeLabels = assignRegimeLabels(states);
  const labelledStates: HMMState[] = states.map((s, i) => ({ ...s, label: regimeLabels[i] }));

  // Hard decoding (Viterbi)
  const stateSeq = viterbi(logRets, labelledStates, A, pi);

  // Soft decoding (forward-backward)
  const { alpha } = forward(logRets, labelledStates, A, pi);
  const beta       = backward(logRets, labelledStates, A);
  const probSeq    = logRets.map((_, t) => {
    const logPost = alpha[t].map((a, j) => a + beta[t][j]);
    const lse     = logSumExp(logPost);
    return logPost.map(lp => Math.exp(lp - lse));
  });

  const segments = buildSegments(dates, stateSeq, probSeq, regimeLabels);

  // AIC = -2 * logLikelihood + 2 * nParams
  const nParams  = nStates * (nStates - 1) + nStates * 2 + (nStates - 1);
  const aic      = parseFloat((-2 * logLikelihood + 2 * nParams).toFixed(2));

  const model: HMMModel = {
    nStates,
    states: labelledStates,
    transitionMatrix: A,
    initialProbs: pi,
    logLikelihood: parseFloat(logLikelihood.toFixed(4)),
    aic,
  };

  return {
    model,
    stateSequence:  stateSeq,
    probSequence:   probSeq,
    regimeLabels:   stateSeq.map(s => regimeLabels[s]),
    segments,
  };
}

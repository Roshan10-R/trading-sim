/**
 * db/repositories/alertRepository.ts
 * ─────────────────────────────────────────────────────────────────
 * All database operations for monitoring alerts.
 * ─────────────────────────────────────────────────────────────────
 */

import { query, queryOne } from '../client';
import { MonitoringAlert } from '../../types';

function rowToAlert(row: any): MonitoringAlert {
  return {
    id:           row.id,
    patternId:    row.pattern_id,
    patternName:  row.pattern_name,
    alertType:    row.alert_type,
    confidence:   parseFloat(row.confidence),
    message:      row.message,
    regime:       row.regime,
    acknowledged: row.acknowledged,
    timestamp:    row.created_at,
  };
}

export async function getAllAlerts(
  acknowledgedFilter?: boolean
): Promise<MonitoringAlert[]> {
  const rows = acknowledgedFilter !== undefined
    ? await query(
        `SELECT * FROM alerts WHERE acknowledged = $1 ORDER BY created_at DESC LIMIT 200`,
        [acknowledgedFilter]
      )
    : await query(
        `SELECT * FROM alerts ORDER BY created_at DESC LIMIT 200`
      );
  return rows.map(rowToAlert);
}

export async function saveAlert(alert: MonitoringAlert): Promise<MonitoringAlert> {
  const row = await queryOne(`
    INSERT INTO alerts (
      id, pattern_id, pattern_name, alert_type,
      confidence, message, regime, acknowledged
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (id) DO UPDATE SET
      acknowledged    = EXCLUDED.acknowledged,
      acknowledged_at = CASE
        WHEN EXCLUDED.acknowledged = TRUE THEN NOW()
        ELSE alerts.acknowledged_at
      END
    RETURNING *
  `, [
    alert.id,
    alert.patternId,
    alert.patternName,
    alert.alertType,
    alert.confidence,
    alert.message,
    alert.regime,
    alert.acknowledged,
  ]);
  return rowToAlert(row);
}

export async function acknowledgeAlert(id: string): Promise<boolean> {
  const rows = await query(`
    UPDATE alerts
    SET acknowledged = TRUE, acknowledged_at = NOW()
    WHERE id = $1
    RETURNING id
  `, [id]);
  return rows.length > 0;
}

export async function getUnacknowledgedCount(): Promise<number> {
  const row = await queryOne<{ count: string }>(`
    SELECT COUNT(*) AS count FROM alerts WHERE acknowledged = FALSE
  `);
  return parseInt(row?.count ?? '0', 10);
}

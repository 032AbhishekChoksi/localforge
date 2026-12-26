export interface DestructiveSqlFinding {
  rule: string;
  snippet: string;
}

export interface SqlSafetyAnalysis {
  destructive: boolean;
  findings: DestructiveSqlFinding[];
}

const DESTRUCTIVE_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: "DROP TABLE", regex: /\bDROP\s+TABLE\b/gi },
  { rule: "DROP COLUMN", regex: /\bDROP\s+COLUMN\b/gi },
  { rule: "DROP SCHEMA", regex: /\bDROP\s+SCHEMA\b/gi },
  { rule: "DROP DATABASE", regex: /\bDROP\s+DATABASE\b/gi },
  { rule: "TRUNCATE", regex: /\bTRUNCATE\b/gi },
  { rule: "RENAME TABLE/COLUMN", regex: /\bRENAME\s+(?:TO|COLUMN)\b/gi },
  { rule: "ALTER COLUMN TYPE", regex: /\bALTER\s+COLUMN\s+[\w".]+\s+(?:SET\s+DATA\s+)?TYPE\b/gi },
  { rule: "ALTER TABLE RENAME", regex: /\bALTER\s+TABLE\s+[\w".]+\s+RENAME\b/gi },
];

function stripSqlComments(sql: string): string {
  // Remove block comments /* ... */ and line comments -- ...
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ");
}

/**
 * Detect destructive DDL/DML operations that require explicit user approval
 * before applying against a project database (section 8.7).
 */
export function analyzeSqlDestructiveness(sql: string): SqlSafetyAnalysis {
  const cleaned = stripSqlComments(sql);
  const findings: DestructiveSqlFinding[] = [];

  for (const { rule, regex } of DESTRUCTIVE_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(cleaned);
    if (match) {
      findings.push({ rule, snippet: match[0].trim().slice(0, 80) });
    }
  }

  // Flag DELETE FROM <table> without a WHERE clause in that statement
  for (const stmt of cleaned.split(";")) {
    const trimmed = stmt.trim();
    if (/^DELETE\s+FROM\b/i.test(trimmed) && !/\bWHERE\b/i.test(trimmed)) {
      findings.push({ rule: "DELETE WITHOUT WHERE", snippet: trimmed.slice(0, 80) });
    }
  }

  return { destructive: findings.length > 0, findings };
}

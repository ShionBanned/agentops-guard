export type Locale = 'es' | 'en';

export type RiskLevel = 'low' | 'medium' | 'high';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'paused_hitl'
  | 'budget_halted'
  | 'completed'
  | 'rolled_back'
  | 'rejected';

export type StepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'approved'
  | 'completed'
  | 'rejected'
  | 'rolled_back'
  | 'budget_blocked';

export interface LocalizedText {
  es: string;
  en: string;
}

export interface PolicyConfig {
  requireHighRiskApproval: boolean;
  requireMediumRiskApproval: boolean;
  requireExternalWriteApproval: boolean;
  perStepCostGateUsd: number;
}

export interface AgentStep {
  id: string;
  index: number;
  agent: string;
  tool: string;
  title: LocalizedText;
  summary: LocalizedText;
  risk: RiskLevel;
  externalWrite: boolean;
  checkpoint: boolean;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  payloadPreview: string;
  diffPreview?: string;
  outputPreview: LocalizedText;
  status: StepStatus;
  gateReason?: LocalizedText;
  operatorNote?: string;
  executedAt?: string;
}

export type AuditEventType =
  | 'run_started'
  | 'step_auto_approved'
  | 'step_completed'
  | 'hitl_paused'
  | 'hitl_approved'
  | 'hitl_rejected'
  | 'budget_halted'
  | 'budget_updated'
  | 'rollback_executed'
  | 'run_completed';

export interface AuditEntry {
  id: string;
  timestamp: string;
  type: AuditEventType;
  actor: string;
  stepId?: string;
  stepTitle?: LocalizedText;
  costUsd?: number;
  message: LocalizedText;
  note?: string;
}

export interface AgentRun {
  id: string;
  slug: string;
  name: LocalizedText;
  category: LocalizedText;
  description: LocalizedText;
  repoOrTarget: string;
  model: string;
  budgetCapUsd: number;
  status: RunStatus;
  currentStepIndex: number;
  createdAt: string;
  updatedAt: string;
  steps: AgentStep[];
  auditLog: AuditEntry[];
}

export interface GuardStore {
  version: number;
  selectedRunId: string;
  policy: PolicyConfig;
  runs: AgentRun[];
}

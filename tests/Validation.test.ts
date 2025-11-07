// ValidationContract.test.ts

import { describe, it, expect, beforeEach } from "vitest";

const ERR_UNAUTHORIZED = 300;
const ERR_SUBMISSION_NOT_FOUND = 301;
const ERR_SUBMISSION_ALREADY_VALIDATED = 302;
const ERR_INVALID_SCHEMA_VERSION = 303;
const ERR_VALIDATION_FAILED = 304;
const ERR_ORACLE_NOT_REGISTERED = 305;
const ERR_VALIDATION_IN_PROGRESS = 307;

interface ValidationResult {
  "submission-id": bigint;
  validator: string;
  passed: boolean;
  score: bigint;
  details: string;
  timestamp: bigint;
  "block-height": bigint;
}

interface Submission {
  "submission-id": bigint;
  operator: string;
  "schema-version": bigint;
  status: string;
  validated: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T | number;
}

class ValidationContractMock {
  state: {
    submissionContract: string;
    schemaContract: string;
    oracleRegistryContract: string;
    validationResults: Map<bigint, ValidationResult>;
    validationInProgress: Map<bigint, boolean>;
    submissions: Map<bigint, Submission>;
    registeredOracles: Set<string>;
    currentSchemaVersion: bigint;
  } = {
    submissionContract: "submission",
    schemaContract: "schema",
    oracleRegistryContract: "oracle",
    validationResults: new Map(),
    validationInProgress: new Map(),
    submissions: new Map(),
    registeredOracles: new Set(),
    currentSchemaVersion: BigInt(1),
  };
  blockHeight: bigint = BigInt(2000);
  caller: string = "ST1ORACLE";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      submissionContract: "submission",
      schemaContract: "schema",
      oracleRegistryContract: "oracle",
      validationResults: new Map(),
      validationInProgress: new Map(),
      submissions: new Map(),
      registeredOracles: new Set(["ST1ORACLE"]),
      currentSchemaVersion: BigInt(1),
    };
    this.blockHeight = BigInt(2000);
    this.caller = "ST1ORACLE";
    this.state.submissions.set(BigInt(0), {
      "submission-id": BigInt(0),
      operator: "ST1OPERATOR",
      "schema-version": BigInt(1),
      status: "pending",
      validated: false,
    });
  }

  getSubmission(submissionId: bigint): Submission | null {
    return this.state.submissions.get(submissionId) || null;
  }

  getCurrentSchemaVersion(): Result<bigint> {
    return { ok: true, value: this.state.currentSchemaVersion };
  }

  isOracleRegistered(oracle: string): boolean {
    return this.state.registeredOracles.has(oracle);
  }

  markValidated(submissionId: bigint): Result<boolean> {
    const sub = this.state.submissions.get(submissionId);
    if (!sub) return { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
    this.state.submissions.set(submissionId, {
      ...sub,
      status: "validated",
      validated: true,
    });
    return { ok: true, value: true };
  }

  rejectSubmission(submissionId: bigint): Result<boolean> {
    const sub = this.state.submissions.get(submissionId);
    if (!sub) return { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
    this.state.submissions.set(submissionId, {
      ...sub,
      status: "rejected",
      validated: false,
    });
    return { ok: true, value: true };
  }

  requestValidation(submissionId: bigint): Result<boolean> {
    if (!this.isOracleRegistered(this.caller))
      return { ok: false, value: ERR_ORACLE_NOT_REGISTERED };
    const sub = this.getSubmission(submissionId);
    if (!sub) return { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
    if (this.state.validationInProgress.has(submissionId))
      return { ok: false, value: ERR_VALIDATION_IN_PROGRESS };
    if (sub["schema-version"] !== this.state.currentSchemaVersion)
      return { ok: false, value: ERR_INVALID_SCHEMA_VERSION };
    this.state.validationInProgress.set(submissionId, true);
    return { ok: true, value: true };
  }

  submitValidationResult(
    submissionId: bigint,
    passed: boolean,
    score: bigint,
    details: string,
    fieldResults: any[]
  ): Result<boolean> {
    if (!this.isOracleRegistered(this.caller))
      return { ok: false, value: ERR_ORACLE_NOT_REGISTERED };
    if (!this.state.validationInProgress.has(submissionId))
      return { ok: false, value: ERR_VALIDATION_IN_PROGRESS };
    if (this.state.validationResults.has(submissionId))
      return { ok: false, value: ERR_SUBMISSION_ALREADY_VALIDATED };
    if (score > BigInt(100)) return { ok: false, value: ERR_VALIDATION_FAILED };

    this.state.validationResults.set(submissionId, {
      "submission-id": submissionId,
      validator: this.caller,
      passed,
      score,
      details,
      timestamp: this.blockHeight,
      "block-height": this.blockHeight,
    });
    this.state.validationInProgress.delete(submissionId);

    if (passed) {
      this.markValidated(submissionId);
    } else {
      this.rejectSubmission(submissionId);
    }
    return { ok: true, value: true };
  }

  getValidationResult(submissionId: bigint): ValidationResult | null {
    return this.state.validationResults.get(submissionId) || null;
  }

  isValidationInProgress(submissionId: bigint): boolean {
    return this.state.validationInProgress.has(submissionId);
  }

  getValidationScore(submissionId: bigint): Result<bigint> {
    const result = this.state.validationResults.get(submissionId);
    return result
      ? { ok: true, value: result.score }
      : { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
  }

  hasPassedValidation(submissionId: bigint): Result<boolean> {
    const result = this.state.validationResults.get(submissionId);
    return result
      ? { ok: true, value: result.passed }
      : { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
  }
}

describe("ValidationContract", () => {
  let contract: ValidationContractMock;

  beforeEach(() => {
    contract = new ValidationContractMock();
    contract.reset();
  });

  it("requests validation successfully", () => {
    const result = contract.requestValidation(BigInt(0));
    expect(result.ok).toBe(true);
    expect(contract.isValidationInProgress(BigInt(0))).toBe(true);
  });

  it("rejects validation request from unregistered oracle", () => {
    contract.caller = "ST2FAKE";
    contract.state.registeredOracles.clear();
    const result = contract.requestValidation(BigInt(0));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ORACLE_NOT_REGISTERED);
  });

  it("rejects duplicate validation request", () => {
    contract.requestValidation(BigInt(0));
    const result = contract.requestValidation(BigInt(0));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VALIDATION_IN_PROGRESS);
  });

  it("submits passing validation result", () => {
    contract.requestValidation(BigInt(0));
    const result = contract.submitValidationResult(
      BigInt(0),
      true,
      BigInt(95),
      "All checks passed",
      []
    );
    expect(result.ok).toBe(true);
    const validation = contract.getValidationResult(BigInt(0));
    expect(validation?.passed).toBe(true);
    expect(validation?.score).toBe(BigInt(95));
    const sub = contract.getSubmission(BigInt(0));
    expect(sub?.status).toBe("validated");
  });

  it("submits failing validation result", () => {
    contract.requestValidation(BigInt(0));
    const result = contract.submitValidationResult(
      BigInt(0),
      false,
      BigInt(45),
      "Voltage out of range",
      []
    );
    expect(result.ok).toBe(true);
    const validation = contract.getValidationResult(BigInt(0));
    expect(validation?.passed).toBe(false);
    const sub = contract.getSubmission(BigInt(0));
    expect(sub?.status).toBe("rejected");
  });

  it("rejects validation result without prior request", () => {
    const result = contract.submitValidationResult(
      BigInt(0),
      true,
      BigInt(90),
      "",
      []
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VALIDATION_IN_PROGRESS);
  });

  it("retrieves validation score and pass status", () => {
    contract.requestValidation(BigInt(0));
    contract.submitValidationResult(BigInt(0), true, BigInt(88), "", []);
    const score = contract.getValidationScore(BigInt(0));
    const passed = contract.hasPassedValidation(BigInt(0));
    expect(score.ok).toBe(true);
    expect(score.value).toBe(BigInt(88));
    expect(passed.ok).toBe(true);
    expect(passed.value).toBe(true);
  });
});

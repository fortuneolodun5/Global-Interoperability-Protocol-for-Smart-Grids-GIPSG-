// DataSubmission.test.ts

import { describe, it, expect, beforeEach } from "vitest";
import {
  buffCV,
  uintCV,
  stringAsciiCV,
  listCV,
  tupleCV,
  some,
  none,
} from "@stacks/transactions";

const ERR_UNAUTHORIZED = 200;
const ERR_SCHEMA_NOT_ACTIVE = 201;
const ERR_INVALID_DATA_HASH = 202;
const ERR_INVALID_METADATA = 203;
const ERR_SUBMISSION_NOT_FOUND = 204;
const ERR_ALREADY_SUBMITTED = 205;
const ERR_OPERATOR_NOT_REGISTERED = 207;
const ERR_FIELD_MISMATCH = 208;
const ERR_REQUIRED_FIELD_MISSING = 209;
const ERR_INVALID_FIELD_VALUE = 210;

interface Submission {
  "submission-id": bigint;
  operator: string;
  "data-hash": Uint8Array;
  "schema-version": bigint;
  timestamp: bigint;
  "block-height": bigint;
  metadata: Array<{ key: string; value: string }>;
  status: string;
  validated: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T | number;
}

class DataSubmissionContractMock {
  state: {
    schemaContract: string;
    registryContract: string;
    nextSubmissionId: bigint;
    submissions: Map<bigint, Submission>;
    submissionsByHash: Map<string, bigint>;
    registeredOperators: Set<string>;
    currentSchemaVersion: bigint;
    schemaFields: Array<{
      name: string;
      type: string;
      unit: string;
      required: boolean;
    }>;
  } = {
    schemaContract: "schema",
    registryContract: "registry",
    nextSubmissionId: BigInt(0),
    submissions: new Map(),
    submissionsByHash: new Map(),
    registeredOperators: new Set(),
    currentSchemaVersion: BigInt(1),
    schemaFields: [],
  };
  blockHeight: bigint = BigInt(1000);
  caller: string = "ST1OPERATOR";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      schemaContract: "schema",
      registryContract: "registry",
      nextSubmissionId: BigInt(0),
      submissions: new Map(),
      submissionsByHash: new Map(),
      registeredOperators: new Set(["ST1OPERATOR"]),
      currentSchemaVersion: BigInt(1),
      schemaFields: [
        { name: "energy", type: "uint", unit: "kWh", required: true },
        { name: "voltage", type: "uint", unit: "V", required: false },
      ],
    };
    this.blockHeight = BigInt(1000);
    this.caller = "ST1OPERATOR";
  }

  getCurrentSchemaVersion(): Result<bigint> {
    return { ok: true, value: this.state.currentSchemaVersion };
  }

  getSchema(version: bigint): any {
    if (version !== this.state.currentSchemaVersion) return null;
    return {
      fields: this.state.schemaFields,
    };
  }

  isOperatorRegistered(operator: string): boolean {
    return this.state.registeredOperators.has(operator);
  }

  submitData(
    dataHash: Uint8Array,
    schemaVersion: bigint,
    fieldValues: Array<{ name: string; value: string }>,
    metadata: Array<{ key: string; value: string }>
  ): Result<bigint> {
    if (!this.isOperatorRegistered(this.caller))
      return { ok: false, value: ERR_OPERATOR_NOT_REGISTERED };
    if (dataHash.length !== 32)
      return { ok: false, value: ERR_INVALID_DATA_HASH };
    if (schemaVersion !== this.state.currentSchemaVersion)
      return { ok: false, value: ERR_SCHEMA_NOT_ACTIVE };
    const hashKey = Array.from(dataHash).join(",");
    if (this.state.submissionsByHash.has(hashKey))
      return { ok: false, value: ERR_ALREADY_SUBMITTED };
    if (!this.validateMetadata(metadata))
      return { ok: false, value: ERR_INVALID_METADATA };
    if (!this.validateFieldValues(fieldValues))
      return { ok: false, value: ERR_INVALID_FIELD_VALUE };

    const id = this.state.nextSubmissionId;
    this.state.submissions.set(id, {
      "submission-id": id,
      operator: this.caller,
      "data-hash": dataHash,
      "schema-version": schemaVersion,
      timestamp: this.blockHeight,
      "block-height": this.blockHeight,
      metadata,
      status: "pending",
      validated: false,
    });
    this.state.submissionsByHash.set(hashKey, id);
    this.state.nextSubmissionId += BigInt(1);
    return { ok: true, value: id };
  }

  markValidated(submissionId: bigint): Result<boolean> {
    const sub = this.state.submissions.get(submissionId);
    if (!sub) return { ok: false, value: ERR_SUBMISSION_NOT_FOUND };
    if (!this.isOperatorRegistered(this.caller))
      return { ok: false, value: ERR_UNAUTHORIZED };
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
    if (!this.isOperatorRegistered(this.caller))
      return { ok: false, value: ERR_UNAUTHORIZED };
    this.state.submissions.set(submissionId, {
      ...sub,
      status: "rejected",
      validated: false,
    });
    return { ok: true, value: true };
  }

  getSubmission(id: bigint): Submission | null {
    return this.state.submissions.get(id) || null;
  }

  getSubmissionByHash(dataHash: Uint8Array): bigint | null {
    return (
      this.state.submissionsByHash.get(Array.from(dataHash).join(",")) || null
    );
  }

  getSubmissionCount(): Result<bigint> {
    return { ok: true, value: this.state.nextSubmissionId };
  }

  private validateMetadata(
    metadata: Array<{ key: string; value: string }>
  ): boolean {
    return metadata.every(
      (m) => m.key.length > 0 && m.key.length <= 32 && m.value.length <= 128
    );
  }

  private validateFieldValues(
    fieldValues: Array<{ name: string; value: string }>
  ): boolean {
    return fieldValues.every((fv) => {
      const schemaField = this.state.schemaFields.find(
        (sf) => sf.name === fv.name
      );
      if (!schemaField) return false;
      if (schemaField.required && fv.value.length === 0) return false;
      return true;
    });
  }
}

describe("DataSubmission Contract", () => {
  let contract: DataSubmissionContractMock;

  beforeEach(() => {
    contract = new DataSubmissionContractMock();
    contract.reset();
  });

  it("submits valid data successfully", () => {
    const dataHash = new Uint8Array(32).fill(5);
    const fieldValues = [
      { name: "energy", value: "1000" },
      { name: "voltage", value: "220" },
    ];
    const metadata = [{ key: "source", value: "sensor-001" }];
    const result = contract.submitData(
      dataHash,
      BigInt(1),
      fieldValues,
      metadata
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(BigInt(0));
    const submission = contract.getSubmission(BigInt(0));
    expect(submission?.operator).toBe("ST1OPERATOR");
    expect(submission?.status).toBe("pending");
    expect(submission?.validated).toBe(false);
  });

  it("rejects submission with wrong schema version", () => {
    const dataHash = new Uint8Array(32).fill(6);
    const result = contract.submitData(dataHash, BigInt(2), [], []);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_SCHEMA_NOT_ACTIVE);
  });

  it("rejects duplicate data hash", () => {
    const dataHash = new Uint8Array(32).fill(7);
    contract.submitData(
      dataHash,
      BigInt(1),
      [{ name: "energy", value: "500" }],
      []
    );
    const result = contract.submitData(
      dataHash,
      BigInt(1),
      [{ name: "energy", value: "600" }],
      []
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_SUBMITTED);
  });

  it("rejects unregistered operator", () => {
    contract.caller = "ST2UNKNOWN";
    contract.state.registeredOperators.clear();
    const result = contract.submitData(new Uint8Array(32), BigInt(1), [], []);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_OPERATOR_NOT_REGISTERED);
  });

  it("marks submission as validated", () => {
    const dataHash = new Uint8Array(32).fill(9);
    contract.submitData(
      dataHash,
      BigInt(1),
      [{ name: "energy", value: "300" }],
      []
    );
    const result = contract.markValidated(BigInt(0));
    expect(result.ok).toBe(true);
    const sub = contract.getSubmission(BigInt(0));
    expect(sub?.status).toBe("validated");
    expect(sub?.validated).toBe(true);
  });

  it("returns correct submission count", () => {
    contract.submitData(
      new Uint8Array(32).fill(12),
      BigInt(1),
      [{ name: "energy", value: "600" }],
      []
    );
    contract.submitData(
      new Uint8Array(32).fill(13),
      BigInt(1),
      [{ name: "energy", value: "700" }],
      []
    );
    const count = contract.getSubmissionCount();
    expect(count.ok).toBe(true);
    expect(count.value).toBe(BigInt(2));
  });
});

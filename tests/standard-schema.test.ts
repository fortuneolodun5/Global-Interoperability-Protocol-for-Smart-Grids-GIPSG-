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

const ERR_UNAUTHORIZED = 100;
const ERR_INVALID_VERSION = 101;
const ERR_SCHEMA_NOT_FOUND = 102;
const ERR_SCHEMA_INACTIVE = 103;
const ERR_ALREADY_ACTIVE = 104;
const ERR_INVALID_FIELD_NAME = 105;
const ERR_INVALID_FIELD_TYPE = 106;
const ERR_INVALID_UNIT = 107;
const ERR_FIELD_LIMIT = 108;
const ERR_DUPLICATE_FIELD = 109;
const ERR_INVALID_HASH = 110;
const ERR_GOVERNANCE_ONLY = 111;
const ERR_PROPOSAL_EXISTS = 112;
const ERR_PROPOSAL_NOT_FOUND = 113;
const ERR_VERSION_ZERO = 114;

interface Schema {
  version: bigint;
  name: string;
  description: string;
  "schema-hash": Uint8Array;
  fields: Array<{
    name: string;
    type: string;
    unit: string;
    required: boolean;
  }>;
  proposer: string;
  "proposed-at": bigint;
  "activated-at"?: bigint;
  active: boolean;
}

interface Proposal {
  "schema-version": bigint;
  name: string;
  description: string;
  "schema-hash": Uint8Array;
  fields: Array<{
    name: string;
    type: string;
    unit: string;
    required: boolean;
  }>;
  status: string;
  "votes-for": bigint;
  "votes-against": bigint;
  executed: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T | number;
}

class StandardSchemaContractMock {
  state: {
    currentSchemaVersion: bigint;
    governanceContract: string | null;
    nextProposalId: bigint;
    schemas: Map<bigint, Schema>;
    proposals: Map<bigint, Proposal>;
  } = {
    currentSchemaVersion: BigInt(0),
    governanceContract: null,
    nextProposalId: BigInt(0),
    schemas: new Map(),
    proposals: new Map(),
  };
  blockHeight: bigint = BigInt(100);
  caller: string = "ST1GOV";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      currentSchemaVersion: BigInt(0),
      governanceContract: null,
      nextProposalId: BigInt(0),
      schemas: new Map(),
      proposals: new Map(),
    };
    this.blockHeight = BigInt(100);
    this.caller = "ST1GOV";
  }

  setGovernanceContract(contract: string): Result<boolean> {
    if (this.state.governanceContract !== null)
      return { ok: false, value: ERR_UNAUTHORIZED };
    this.state.governanceContract = contract;
    return { ok: true, value: true };
  }

  proposeSchema(
    version: bigint,
    name: string,
    description: string,
    schemaHash: Uint8Array,
    fields: Array<{
      name: string;
      type: string;
      unit: string;
      required: boolean;
    }>
  ): Result<bigint> {
    if (!this.isGovernance()) return { ok: false, value: ERR_GOVERNANCE_ONLY };
    if (version === BigInt(0)) return { ok: false, value: ERR_VERSION_ZERO };
    if (schemaHash.length !== 32) return { ok: false, value: ERR_INVALID_HASH };
    if (name.length === 0 || name.length > 64)
      return { ok: false, value: ERR_INVALID_FIELD_NAME };
    if (this.hasDuplicateFields(fields))
      return { ok: false, value: ERR_DUPLICATE_FIELD };
    if (!this.validateFields(fields))
      return { ok: false, value: ERR_INVALID_FIELD_TYPE };
    if (this.state.schemas.has(version))
      return { ok: false, value: ERR_PROPOSAL_EXISTS };

    const id = this.state.nextProposalId;
    this.state.proposals.set(id, {
      "schema-version": version,
      name,
      description,
      "schema-hash": schemaHash,
      fields,
      status: "pending",
      "votes-for": BigInt(0),
      "votes-against": BigInt(0),
      executed: false,
    });
    this.state.nextProposalId += BigInt(1);
    return { ok: true, value: id };
  }

  voteOnProposal(id: bigint, support: boolean): Result<boolean> {
    const proposal = this.state.proposals.get(id);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (proposal.executed) return { ok: false, value: ERR_PROPOSAL_EXISTS };
    this.state.proposals.set(id, {
      ...proposal,
      "votes-for": support
        ? proposal["votes-for"] + BigInt(1)
        : proposal["votes-for"],
      "votes-against": support
        ? proposal["votes-against"]
        : proposal["votes-against"] + BigInt(1),
    });
    return { ok: true, value: true };
  }

  executeProposal(id: bigint): Result<boolean> {
    const proposal = this.state.proposals.get(id);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (!this.isGovernance()) return { ok: false, value: ERR_GOVERNANCE_ONLY };
    if (proposal.executed) return { ok: false, value: ERR_PROPOSAL_EXISTS };
    if (proposal["votes-for"] < proposal["votes-against"])
      return { ok: false, value: ERR_UNAUTHORIZED };

    this.state.schemas.set(proposal["schema-version"], {
      version: proposal["schema-version"],
      name: proposal.name,
      description: proposal.description,
      "schema-hash": proposal["schema-hash"],
      fields: proposal.fields,
      proposer: this.caller,
      "proposed-at": this.blockHeight,
      "activated-at": this.blockHeight,
      active: true,
    });
    this.state.currentSchemaVersion = proposal["schema-version"];
    this.state.proposals.set(id, {
      ...proposal,
      executed: true,
      status: "executed",
    });
    return { ok: true, value: true };
  }

  deactivateCurrentSchema(): Result<boolean> {
    const version = this.state.currentSchemaVersion;
    const schema = this.state.schemas.get(version);
    if (!schema) return { ok: false, value: ERR_SCHEMA_NOT_FOUND };
    if (!this.isGovernance()) return { ok: false, value: ERR_GOVERNANCE_ONLY };
    if (!schema.active) return { ok: false, value: ERR_SCHEMA_INACTIVE };
    this.state.schemas.set(version, {
      ...schema,
      active: false,
      "activated-at": undefined,
    });
    return { ok: true, value: true };
  }

  getCurrentSchemaVersion(): Result<bigint> {
    return { ok: true, value: this.state.currentSchemaVersion };
  }

  getSchema(version: bigint): Schema | null {
    return this.state.schemas.get(version) || null;
  }

  getCurrentSchema(): Schema | null {
    return this.getSchema(this.state.currentSchemaVersion);
  }

  getProposal(id: bigint): Proposal | null {
    return this.state.proposals.get(id) || null;
  }

  isSchemaActive(version: bigint): boolean {
    const s = this.state.schemas.get(version);
    return !!s && s.active && s["activated-at"] !== undefined;
  }

  private isGovernance(): boolean {
    return this.state.governanceContract === this.caller;
  }

  private hasDuplicateFields(fields: Array<{ name: string }>): boolean {
    const names = fields.map((f) => f.name);
    return new Set(names).size !== names.length;
  }

  private validateFields(
    fields: Array<{ type: string; unit: string }>
  ): boolean {
    return fields.every(
      (f) =>
        ["uint", "int", "string", "buff", "bool", "timestamp"].includes(
          f.type
        ) &&
        [
          "kWh",
          "MW",
          "V",
          "Hz",
          "A",
          "W",
          "%",
          "USD",
          "EUR",
          "STX",
          "",
        ].includes(f.unit)
    );
  }
}

describe("StandardSchemaContract", () => {
  let contract: StandardSchemaContractMock;

  beforeEach(() => {
    contract = new StandardSchemaContractMock();
    contract.reset();
    contract.setGovernanceContract("ST1GOV");
  });

  it("sets governance contract once", () => {
    contract.reset();
    const r1 = contract.setGovernanceContract("ST1GOV");
    expect(r1.ok).toBe(true);
    const r2 = contract.setGovernanceContract("ST2GOV");
    expect(r2.ok).toBe(false);
    expect(r2.value).toBe(ERR_UNAUTHORIZED);
  });

  it("proposes valid schema", () => {
    const fields = [
      { name: "energy", type: "uint", unit: "kWh", required: true },
      { name: "voltage", type: "uint", unit: "V", required: false },
    ];
    const result = contract.proposeSchema(
      BigInt(1),
      "Grid Standard v1",
      "Global energy data format",
      new Uint8Array(32).fill(1),
      fields
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(BigInt(0));
    const proposal = contract.getProposal(BigInt(0));
    expect(proposal?.name).toBe("Grid Standard v1");
    expect(proposal?.fields).toEqual(fields);
  });

  it("rejects duplicate field names", () => {
    const fields = [
      { name: "energy", type: "uint", unit: "kWh", required: true },
      { name: "energy", type: "uint", unit: "MW", required: false },
    ];
    const result = contract.proposeSchema(
      BigInt(1),
      "Dup",
      "",
      new Uint8Array(32),
      fields
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DUPLICATE_FIELD);
  });

  it("rejects invalid field type", () => {
    const fields = [
      { name: "x", type: "invalid", unit: "kWh", required: true },
    ];
    const result = contract.proposeSchema(
      BigInt(1),
      "Bad",
      "",
      new Uint8Array(32),
      fields
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_FIELD_TYPE);
  });

  it("rejects non-governance proposal", () => {
    contract.caller = "ST2USER";
    const result = contract.proposeSchema(
      BigInt(1),
      "X",
      "",
      new Uint8Array(32),
      []
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_GOVERNANCE_ONLY);
  });

  it("votes and executes proposal", () => {
    contract.proposeSchema(BigInt(1), "Test", "", new Uint8Array(32).fill(2), [
      { name: "p", type: "uint", unit: "W", required: true },
    ]);
    contract.voteOnProposal(BigInt(0), true);
    contract.voteOnProposal(BigInt(0), true);
    const exec = contract.executeProposal(BigInt(0));
    expect(exec.ok).toBe(true);
    expect(contract.getCurrentSchemaVersion().value).toBe(BigInt(1));
    const schema = contract.getCurrentSchema();
    expect(schema?.active).toBe(true);
  });

  it("rejects execution with insufficient votes", () => {
    contract.proposeSchema(BigInt(1), "X", "", new Uint8Array(32), []);
    contract.voteOnProposal(BigInt(0), false);
    const result = contract.executeProposal(BigInt(0));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("deactivates current schema", () => {
    contract.proposeSchema(BigInt(1), "X", "", new Uint8Array(32), []);
    contract.voteOnProposal(BigInt(0), true);
    contract.executeProposal(BigInt(0));
    const result = contract.deactivateCurrentSchema();
    expect(result.ok).toBe(true);
    const schema = contract.getSchema(BigInt(1));
    expect(schema?.active).toBe(false);
  });

  it("returns correct current version", () => {
    expect(contract.getCurrentSchemaVersion().value).toBe(BigInt(0));
    contract.proposeSchema(BigInt(2), "V2", "", new Uint8Array(32).fill(3), []);
    contract.voteOnProposal(BigInt(0), true);
    contract.executeProposal(BigInt(0));
    expect(contract.getCurrentSchemaVersion().value).toBe(BigInt(2));
  });
});

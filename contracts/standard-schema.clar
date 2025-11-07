(define-constant ERR-UNAUTHORIZED u100)
(define-constant ERR-INVALID-VERSION u101)
(define-constant ERR-SCHEMA-NOT-FOUND u102)
(define-constant ERR-SCHEMA-INACTIVE u103)
(define-constant ERR-ALREADY-ACTIVE u104)
(define-constant ERR-INVALID-FIELD-NAME u105)
(define-constant ERR-INVALID-FIELD-TYPE u106)
(define-constant ERR-INVALID-UNIT u107)
(define-constant ERR-FIELD-LIMIT u108)
(define-constant ERR-DUPLICATE-FIELD u109)
(define-constant ERR-INVALID-HASH u110)
(define-constant ERR-GOVERNANCE-ONLY u111)
(define-constant ERR-PROPOSAL-EXISTS u112)
(define-constant ERR-PROPOSAL-NOT-FOUND u113)
(define-constant ERR-VERSION-ZERO u114)

(define-data-var current-schema-version uint u0)
(define-data-var governance-contract (optional principal) none)
(define-data-var next-proposal-id uint u0)

(define-map schemas
  uint
  {
    version: uint,
    name: (string-ascii 64),
    description: (string-ascii 256),
    schema-hash: (buff 32),
    fields: (list 50 {name: (string-ascii 32), type: (string-ascii 16), unit: (string-ascii 16), required: bool}),
    proposer: principal,
    proposed-at: uint,
    activated-at: (optional uint),
    active: bool
  }
)

(define-map proposals
  uint
  {
    schema-version: uint,
    name: (string-ascii 64),
    description: (string-ascii 256),
    schema-hash: (buff 32),
    fields: (list 50 {name: (string-ascii 32), type: (string-ascii 16), unit: (string-ascii 16), required: bool}),
    status: (string-ascii 20),
    votes-for: uint,
    votes-against: uint,
    executed: bool
  }
)

(define-read-only (get-current-schema-version)
  (ok (var-get current-schema-version))
)

(define-read-only (get-schema (version uint))
  (map-get? schemas version)
)

(define-read-only (get-current-schema)
  (let ((version (var-get current-schema-version)))
    (map-get? schemas version)
  )
)

(define-read-only (get-proposal (id uint))
  (map-get? proposals id)
)

(define-private (is-governance)
  (match (var-get governance-contract)
    gov (is-eq tx-sender gov)
    false
  )
)

(define-private (validate-field-name (name (string-ascii 32)))
  (and (> (len name) u0) (<= (len name) u32))
)

(define-private (validate-field-type (type (string-ascii 16)))
  (or
    (is-eq type "uint") (is-eq type "int") (is-eq type "string")
    (is-eq type "buff") (is-eq type "bool") (is-eq type "timestamp")
  )
)

(define-private (validate-unit (unit (string-ascii 16)))
  (or
    (is-eq unit "kWh") (is-eq unit "MW") (is-eq unit "V") (is-eq unit "Hz")
    (is-eq unit "A") (is-eq unit "W") (is-eq unit "%") (is-eq unit "USD")
    (is-eq unit "EUR") (is-eq unit "STX") (is-eq unit "")
  )
)

(define-private (validate-fields (fields (list 50 {name: (string-ascii 32), type: (string-ascii 16), unit: (string-ascii 16), required: bool}))))
  (let ((field-names (map (lambda (f) (get name f)) fields)))
    (and
      (<= (len fields) u50)
      (fold and (map validate-field-name field-names) true)
      (fold and (map (lambda (f) (validate-field-type (get type f))) fields) true)
      (fold and (map (lambda (f) (validate-unit (get unit f))) fields) true)
      (is-eq (len field-names) (len (filter (lambda (n) true) field-names))) ;; no duplicates
    )
  )

(define-private (has-duplicate-fields (fields (list 50 {name: (string-ascii 32), type: (string-ascii 16), unit: (string-ascii 16), required: bool}))))
  (let ((names (map (lambda (f) (get name f)) fields)))
    (let ((unique (default-to (list) (fold (lambda (acc n) (if (is-some (index-of acc n)) acc (append acc n))) (list) names))))
      (not (is-eq (len names) (len unique)))
    )
  )

(define-public (set-governance-contract (contract principal))
  (begin
    (asserts! (is-none (var-get governance-contract)) (err ERR-UNAUTHORIZED))
    (var-set governance-contract (some contract))
    (ok true)
  )
)

(define-public (propose-schema
  (version uint)
  (name (string-ascii 64))
  (description (string-ascii 256))
  (schema-hash (buff 32))
  (fields (list 50 {name: (string-ascii 32), type: (string-ascii 16), unit: (string-ascii 16), required: bool})))
  (let ((proposal-id (var-get next-proposal-id)))
    (asserts! (is-governance) (err ERR-GOVERNANCE-ONLY))
    (asserts! (> version u0) (err ERR-VERSION-ZERO))
    (asserts! (is-eq (len schema-hash) u32) (err ERR-INVALID-HASH))
    (asserts! (and (> (len name) u0) (<= (len name) u64)) (err ERR-INVALID-FIELD-NAME))
    (asserts! (<= (len description) u256) true)
    (asserts! (not (has-duplicate-fields fields)) (err ERR-DUPLICATE-FIELD))
    (asserts! (validate-fields fields) (err ERR-INVALID-FIELD-TYPE))
    (asserts! (is-none (map-get? schemas version)) (err ERR-PROPOSAL-EXISTS))
    (map-set proposals proposal-id
      {
        schema-version: version,
        name: name,
        description: description,
        schema-hash: schema-hash,
        fields: fields,
        status: "pending",
        votes-for: u0,
        votes-against: u0,
        executed: false
      }
    )
    (var-set next-proposal-id (+ proposal-id u1))
    (ok proposal-id)
  )
)

(define-public (vote-on-proposal (id uint) (support bool))
  (let ((proposal (unwrap! (map-get? proposals id) (err ERR-PROPOSAL-NOT-FOUND))))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXISTS))
    (map-set proposals id
      (merge proposal
        (if support
          {votes-for: (+ (get votes-for proposal) u1)}
          {votes-against: (+ (get votes-against proposal) u1)}
        )
      )
    )
    (ok true)
  )
)

(define-public (execute-proposal (id uint))
  (let ((proposal (unwrap! (map-get? proposals id) (err ERR-PROPOSAL-NOT-FOUND)))
        (version (get schema-version proposal)))
    (asserts! (is-governance) (err ERR-GOVERNANCE-ONLY))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXISTS))
    (asserts! (>= (get votes-for proposal) (get votes-against proposal)) (err ERR-UNAUTHORIZED))
    (map-set schemas version
      {
        version: version,
        name: (get name proposal),
        description: (get description proposal),
        schema-hash: (get schema-hash proposal),
        fields: (get fields proposal),
        proposer: tx-sender,
        proposed-at: block-height,
        activated-at: (some block-height),
        active: true
      }
    )
    (var-set current-schema-version version)
    (map-set proposals id (merge proposal {executed: true, status: "executed"}))
    (ok true)
  )
)

(define-public (deactivate-current-schema)
  (let ((version (var-get current-schema-version))
        (schema (unwrap! (map-get? schemas version) (err ERR-SCHEMA-NOT-FOUND))))
    (asserts! (is-governance) (err ERR-GOVERNANCE-ONLY))
    (asserts! (get active schema) (err ERR-SCHEMA-INACTIVE))
    (map-set schemas version (merge schema {active: false, activated-at: none}))
    (ok true)
  )
)

(define-read-only (is-schema-active (version uint))
  (match (map-get? schemas version)
    s (and (get active s) (is-some (get activated-at s)))
    false
  )
)

(define-read-only (validate-data-against-current (data-hash (buff 32)) (field-values (list 50 (tuple (name (string-ascii 32)) (value (string-ascii 128))))))
  (let ((schema (unwrap! (get-current-schema) (err ERR-SCHEMA-NOT-FOUND))))
    (fold and
      (map
        (lambda (field)
          (let ((schema-field (unwrap! (element-at (get fields schema) (index-of (map (lambda (f) (get name f)) (get fields schema)) (get name field))) (err ERR-INVALID-FIELD-NAME))))
            (and
              (is-eq (get name field) (get name schema-field))
              (if (get required schema-field)
                (> (len (get value field)) u0)
                true
              )
            )
          )
        )
        field-values
      )
      true
    )
  )
)
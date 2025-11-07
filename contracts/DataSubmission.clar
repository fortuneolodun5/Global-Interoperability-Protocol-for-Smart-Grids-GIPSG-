;; DataSubmission.clar

(define-constant ERR-UNAUTHORIZED u200)
(define-constant ERR-SCHEMA-NOT-ACTIVE u201)
(define-constant ERR-INVALID-DATA-HASH u202)
(define-constant ERR-INVALID-METADATA u203)
(define-constant ERR-SUBMISSION-NOT-FOUND u204)
(define-constant ERR-ALREADY-SUBMITTED u205)
(define-constant ERR-INVALID-TIMESTAMP u206)
(define-constant ERR-OPERATOR-NOT-REGISTERED u207)
(define-constant ERR-FIELD-MISMATCH u208)
(define-constant ERR-REQUIRED-FIELD-MISSING u209)
(define-constant ERR-INVALID-FIELD-VALUE u210)

(define-data-var schema-contract principal 'SP000000000000000000002Q6VF78.standard-schema-contract)
(define-data-var registry-contract principal 'SP000000000000000000002Q6VF78.registry-contract)

(define-map submissions
  uint
  {
    submission-id: uint,
    operator: principal,
    data-hash: (buff 32),
    schema-version: uint,
    timestamp: uint,
    block-height: uint,
    metadata: (list 20 {key: (string-ascii 32), value: (string-ascii 128)}),
    status: (string-ascii 20),
    validated: bool
  }
)

(define-map submissions-by-hash (buff 32) uint)
(define-data-var next-submission-id uint u0)

(define-read-only (get-submission (id uint))
  (map-get? submissions id)
)

(define-read-only (get-submission-by-hash (data-hash (buff 32)))
  (map-get? submissions-by-hash data-hash)
)

(define-read-only (get-current-schema-version)
  (contract-call? (var-get schema-contract) get-current-schema-version)
)

(define-read-only (get-schema (version uint))
  (contract-call? (var-get schema-contract) get-schema version)
)

(define-read-only (is-operator-registered (operator principal))
  (is-some (contract-call? (var-get registry-contract) get-operator operator))
)

(define-private (validate-metadata (metadata (list 20 {key: (string-ascii 32), value: (string-ascii 128)}))))
  (fold and
    (map
      (lambda (item)
        (and
          (> (len (get key item)) u0)
          (<= (len (get key item)) u32)
          (<= (len (get value item)) u128)
        )
      )
      metadata
    )
    true
  )

(define-private (validate-data-against-schema (data-hash (buff 32)) (schema-version uint) (field-values (list 50 (tuple (name (string-ascii 32)) (value (string-ascii 128))))))
  (let ((schema (unwrap! (get-schema schema-version) (err ERR-SCHEMA-NOT-ACTIVE))))
    (fold and
      (map
        (lambda (field)
          (let ((schema-field (unwrap! (element-at (get fields schema) (index-of (map (lambda (f) (get name f)) (get fields schema)) (get name field))) (err ERR-FIELD-MISMATCH))))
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

(define-public (submit-data
  (data-hash (buff 32))
  (schema-version uint)
  (field-values (list 50 (tuple (name (string-ascii 32)) (value (string-ascii 128)))))
  (metadata (list 20 {key: (string-ascii 32), value: (string-ascii 128)})))
  (let (
        (submission-id (var-get next-submission-id))
        (current-version (unwrap! (get-current-schema-version) (err ERR-SCHEMA-NOT-ACTIVE)))
      )
    (asserts! (is-operator-registered tx-sender) (err ERR-OPERATOR-NOT-REGISTERED))
    (asserts! (is-eq (len data-hash) u32) (err ERR-INVALID-DATA-HASH))
    (asserts! (is-eq schema-version current-version) (err ERR-SCHEMA-NOT-ACTIVE))
    (asserts! (is-none (map-get? submissions-by-hash data-hash)) (err ERR-ALREADY-SUBMITTED))
    (asserts! (validate-metadata metadata) (err ERR-INVALID-METADATA))
    (asserts! (validate-data-against-schema data-hash schema-version field-values) (err ERR-INVALID-FIELD-VALUE))
    (map-set submissions submission-id
      {
        submission-id: submission-id,
        operator: tx-sender,
        data-hash: data-hash,
        schema-version: schema-version,
        timestamp: (get-block-info? time u0),
        block-height: block-height,
        metadata: metadata,
        status: "pending",
        validated: false
      }
    )
    (map-set submissions-by-hash data-hash submission-id)
    (var-set next-submission-id (+ submission-id u1))
    (print { event: "data-submitted", id: submission-id, hash: data-hash })
    (ok submission-id)
  )
)

(define-public (mark-validated (submission-id uint))
  (let ((submission (unwrap! (map-get? submissions submission-id) (err ERR-SUBMISSION-NOT-FOUND))))
    (asserts! (is-operator-registered tx-sender) (err ERR-UNAUTHORIZED))
    (map-set submissions submission-id
      (merge submission { status: "validated", validated: true })
    )
    (ok true)
  )
)

(define-public (reject-submission (submission-id uint))
  (let ((submission (unwrap! (map-get? submissions submission-id) (err ERR-SUBMISSION-NOT-FOUND))))
    (asserts! (is-operator-registered tx-sender) (err ERR-UNAUTHORIZED))
    (map-set submissions submission-id
      (merge submission { status: "rejected", validated: false })
    )
    (ok true)
  )
)

(define-read-only (get-submission-count)
  (ok (var-get next-submission-id))
)

(define-read-only (get-operator-submissions (operator principal))
  (filter
    (lambda (id) (is-eq (get operator (unwrap! (map-get? submissions id) (err ERR-SUBMISSION-NOT-FOUND))) operator))
    (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9)
  )
)
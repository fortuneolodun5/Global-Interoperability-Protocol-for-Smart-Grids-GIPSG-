;; ValidationContract.clar

(define-constant ERR-UNAUTHORIZED u300)
(define-constant ERR-SUBMISSION-NOT-FOUND u301)
(define-constant ERR-SUBMISSION-ALREADY-VALIDATED u302)
(define-constant ERR-INVALID-SCHEMA-VERSION u303)
(define-constant ERR-VALIDATION-FAILED u304)
(define-constant ERR-ORACLE-NOT-REGISTERED u305)
(define-constant ERR-INVALID-ORACLE-RESPONSE u306)
(define-constant ERR-VALIDATION-IN-PROGRESS u307)

(define-data-var submission-contract principal 'SP000000000000000000002Q6VF78.data-submission-contract)
(define-data-var schema-contract principal 'SP000000000000000000002Q6VF78.standard-schema-contract)
(define-data-var oracle-registry-contract principal 'SP000000000000000000002Q6VF78.oracle-registry-contract)

(define-map validation-results
  uint
  {
    submission-id: uint,
    validator: principal,
    passed: bool,
    score: uint,
    details: (string-ascii 512),
    timestamp: uint,
    block-height: uint
  }
)

(define-map validation-in-progress uint bool)

(define-read-only (get-validation-result (submission-id uint))
  (map-get? validation-results submission-id)
)

(define-read-only (is-validation-in-progress (submission-id uint))
  (default-to false (map-get? validation-in-progress submission-id))
)

(define-read-only (get-submission (submission-id uint))
  (contract-call? (var-get submission-contract) get-submission submission-id)
)

(define-read-only (get-current-schema-version)
  (contract-call? (var-get schema-contract) get-current-schema-version)
)

(define-read-only (get-schema (version uint))
  (contract-call? (var-get schema-contract) get-schema version)
)

(define-private (is-oracle-registered (oracle principal))
  (is-some (contract-call? (var-get oracle-registry-contract) get-oracle oracle))
)

(define-private (validate-field-value (field-name (string-ascii 32)) (field-value (string-ascii 128)) (schema-field {type: (string-ascii 16), unit: (string-ascii 16), required: bool}))
  (let ((type (get type schema-field)))
    (and
      (if (get required schema-field)
        (> (len field-value) u0)
        true
      )
      (or
        (and (is-eq type "uint") (is-some (parse-uint field-value)))
        (and (is-eq type "int") (is-some (parse-int field-value)))
        (and (is-eq type "string") true)
        (and (is-eq type "bool") (or (is-eq field-value "true") (is-eq field-value "false")))
        (and (is-eq type "timestamp") (is-some (parse-uint field-value)))
        true
      )
    )
  )
)

(define-public (request-validation (submission-id uint))
  (let (
        (submission (unwrap! (get-submission submission-id) (err ERR-SUBMISSION-NOT-FOUND)))
        (current-version (unwrap! (get-current-schema-version) (err ERR-INVALID-SCHEMA-VERSION)))
      )
    (asserts! (is-oracle-registered tx-sender) (err ERR-ORACLE-NOT-REGISTERED))
    (asserts! (not (is-validation-in-progress submission-id)) (err ERR-VALIDATION-IN-PROGRESS))
    (asserts! (is-eq (get schema-version submission) current-version) (err ERR-INVALID-SCHEMA-VERSION))
    (map-set validation-in-progress submission-id true)
    (print { event: "validation-requested", submission-id: submission-id, oracle: tx-sender })
    (ok true)
  )
)

(define-public (submit-validation-result
  (submission-id uint)
  (passed bool)
  (score uint)
  (details (string-ascii 512))
  (field-results (list 50 {field: (string-ascii 32), passed: bool, message: (string-ascii 128)})))
  (let (
        (submission (unwrap! (get-submission submission-id) (err ERR-SUBMISSION-NOT-FOUND)))
        (existing-result (map-get? validation-results submission-id))
      )
    (asserts! (is-oracle-registered tx-sender) (err ERR-ORACLE-NOT-REGISTERED))
    (asserts! (is-validation-in-progress submission-id) (err ERR-VALIDATION-IN-PROGRESS))
    (asserts! (is-none existing-result) (err ERR-SUBMISSION-ALREADY-VALIDATED))
    (asserts! (<= score u100) (err ERR-VALIDATION-FAILED))
    (map-set validation-results submission-id
      {
        submission-id: submission-id,
        validator: tx-sender,
        passed: passed,
        score: score,
        details: details,
        timestamp: (get-block-info? time u0),
        block-height: block-height
      }
    )
    (map-delete validation-in-progress submission-id)
    (if passed
      (try! (contract-call? (var-get submission-contract) mark-validated submission-id))
      (try! (contract-call? (var-get submission-contract) reject-submission submission-id))
    )
    (print { event: "validation-completed", submission-id: submission-id, passed: passed, score: score })
    (ok true)
  )
)

(define-read-only (get-validation-score (submission-id uint))
  (match (map-get? validation-results submission-id)
    result (ok (get score result))
    (err ERR-SUBMISSION-NOT-FOUND)
  )
)

(define-read-only (has-passed-validation (submission-id uint))
  (match (map-get? validation-results submission-id)
    result (ok (get passed result))
    (err ERR-SUBMISSION-NOT-FOUND)
  )
)
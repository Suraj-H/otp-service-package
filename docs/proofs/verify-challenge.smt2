; Proof of the attempt limit and single use for verifyChallenge. See docs/invariants.md.
;
; Run:      z3 docs/proofs/verify-challenge.smt2
; Expected: "unsat" for each check, then one "sat".
;
; The model has no fixed number of callers and no fixed limit, so the result is general.
; Each step below is one atomic store operation, or a local decision of one caller.
; Method: induction. The invariant holds at the start, and no step can break it.
; "unsat" means that Z3 found no counterexample, and that none exists.

(set-logic QF_LIA)

; limit = policy.maxVerifyAttempts
(declare-const limit Int)
(assert (>= limit 1))

; State before a step, and state after it (names with 2).
(declare-const exists Bool)  (declare-const exists2 Bool)  ; the record is in the store
(declare-const left Int)     (declare-const left2 Int)     ; attemptsRemaining in the record
(declare-const granted Int)  (declare-const granted2 Int)  ; calls that got an attempt = OTP comparisons
(declare-const active Int)   (declare-const active2 Int)   ; calls that have an attempt and no result yet
(declare-const wins Int)     (declare-const wins2 Int)     ; VERIFIED results

(define-fun invariant ((e Bool) (l Int) (g Int) (a Int) (w Int)) Bool
  (and
    (<= 0 g limit)                       ; attempt limit: never more comparisons than the limit
    (<= 0 w 1)                           ; single use: never more than one VERIFIED
    (<= 0 a) (<= (+ a w) g)              ; each result belongs to one paid attempt
    (=> e (and (>= l 0) (= (+ l g) limit)))  ; the record counts every attempt
    (=> e (= w 0))))                     ; a used challenge is not in the store

(define-fun before () Bool (invariant exists left granted active wins))
(define-fun after () Bool (invariant exists2 left2 granted2 active2 wins2))

; takeAttempt on a record that has attempts left.
(define-fun take () Bool
  (and exists (> left 0)
    exists2 (= left2 (- left 1)) (= granted2 (+ granted 1)) (= active2 (+ active 1)) (= wins2 wins)))

; takeAttempt that gives nothing: no record, or no attempts left.
(define-fun refuse () Bool
  (and (or (not exists) (= left 0))
    (= exists2 exists) (= left2 left) (= granted2 granted) (= active2 active) (= wins2 wins)))

; Wrong OTP: the caller reports INVALID or ATTEMPTS_EXCEEDED. The store does not change.
(define-fun wrong () Bool
  (and (> active 0)
    (= exists2 exists) (= left2 left) (= granted2 granted) (= active2 (- active 1)) (= wins2 wins)))

; Right OTP, and delete returns true: VERIFIED.
(define-fun win () Bool
  (and (> active 0) exists
    (not exists2) (= left2 left) (= granted2 granted) (= active2 (- active 1)) (= wins2 (+ wins 1))))

; Right OTP, but delete returns false: EXPIRED.
(define-fun late () Bool
  (and (> active 0) (not exists)
    (not exists2) (= left2 left) (= granted2 granted) (= active2 (- active 1)) (= wins2 wins)))

; The record expires, or a caller deletes an expired record. Possible at any time.
(define-fun expire () Bool
  (and (not exists2) (= left2 left) (= granted2 granted) (= active2 active) (= wins2 wins)))

(echo "1. The invariant holds after create")
(push)
(assert (and exists (= left limit) (= granted 0) (= active 0) (= wins 0)))
(assert (not before))
(check-sat)
(pop)

(echo "2. No step breaks the invariant")
(push)
(assert before)
(assert (or take refuse wrong win late expire))
(assert (not after))
(check-sat)
(pop)

(echo "3. No step puts a removed record back")
(push)
(assert (not exists))
(assert (or take refuse wrong win late expire))
(assert exists2)
(check-sat)
(pop)

(echo "4. Sanity check: a caller can win with the last attempt")
(push)
(assert before)
(assert (and win (= left 0)))
(check-sat)
(pop)

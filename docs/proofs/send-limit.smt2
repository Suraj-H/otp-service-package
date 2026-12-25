; Proof of the send limit for takeSend. See docs/invariants.md.
;
; Run:      z3 docs/proofs/send-limit.smt2
; Expected: "unsat" for each check, then one "sat".
;
; The model has no fixed limit, window or number of sends, so the result is general.
; takeSend is one atomic step, so parallel calls are the same as calls one after the other.
; Method: induction over the sends. "unsat" means that no counterexample exists.

(declare-const limit Int)   (assert (>= limit 1))    ; maxSends
(declare-const window Int)  (assert (>= window 1))   ; windowMilliseconds

; time(i) is the time of allowed send i. The first `count` sends have happened.
(declare-fun time (Int) Int)
(declare-const count Int)   (assert (>= count 0))
(declare-const now Int)

; Assumption: the clock does not go back.
(assert (forall ((i Int) (j Int)) (=> (and (<= 0 i) (<= i j) (< j count)) (<= (time i) (time j)))))
(assert (forall ((i Int)) (=> (and (<= 0 i) (< i count)) (<= (time i) now))))

; The rule: a send, and the send `limit` places before it, are at least one window apart.
(assert (forall ((i Int)) (=> (and (<= limit i) (< i count)) (>= (- (time i) (time (- i limit))) window))))

; The list in the store holds the newest sends. It is missing if there was no send,
; or if it expired: PEXPIRE removes it one window after the newest send.
(declare-const exists Bool)
(assert (=> (not exists) (or (= count 0) (>= now (+ (time (- count 1)) window)))))

; takeSend allows a send at `now`: no list, fewer than `limit` entries, or the oldest entry left the window.
(define-fun allowed () Bool
  (or (not exists) (< count limit) (<= (+ (time (- count limit)) window) now)))

(echo "1. An allowed send keeps the rule")
(push)
(assert allowed)
(assert (>= count limit))
(assert (< (- now (time (- count limit))) window))
(check-sat)
(pop)

(echo "2. The rule means: no window has more than `limit` sends")
(push)
(declare-const first Int)
(declare-const last Int)
(assert (and (<= 0 first) (< last count) (>= (- last first) limit)))  ; more than `limit` sends
(assert (< (- (time last) (time first)) window))                      ; inside one window
(check-sat)
(pop)

(echo "3. Sanity check: a send after the limit was reached is possible")
(push)
(assert (and allowed exists (= limit 3) (= count 5) (= window 10)))
(check-sat)
(pop)

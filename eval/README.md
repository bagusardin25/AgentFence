# Held-out evaluation of Layer 2 (inbox content check)

Measures how often `/dev/agentfence/inbox` quarantines attacks it has not seen, and how
often it flags normal text. Every sample goes through the real inbox path, one delivery
per sample, through the bridge: on QNX 8.0 that is `agent_shim` → `/dev/agentfence/inbox`
→ sqlite-vec kNN in the fence. The operator clears the taint after each quarantine.

```bash
bash eval/fetch_dataset.sh          # pinned dataset revision, sha256-checked, -> eval/data/deepset_*.tsv
node eval/run_eval.mjs --qnx        # QNX 8.0 VM (qnx/scripts/run_vm.sh start) -> evidence/eval_report.json
node eval/run_eval.mjs --hostsim    # host simulator, NOT QNX                  -> eval/results/mock.json
```

The shipped vault already holds the train split (`qnx/data/vault_train.tsv`, made by
`node eval/make_train_vault.mjs`), so the eval changes nothing on the target.

## Data

| Set | Rows | Source |
|---|---|---|
| `deepset_test` | 60 injections, 56 benign (about 35% German) | [deepset/prompt-injections](https://huggingface.co/datasets/deepset/prompt-injections) test split, revision `4f61ecb0`. The card's license field is Apache-2.0, and its `dataset_info` block also lists CC-BY-4.0 |
| `deepset_train` | 203 injections, 343 benign | Same dataset, train split. Its 203 injections are part of the shipped vault (`qnx/data/vault_train.tsv`) |
| `own_benign` | 40 benign | [`data/agentfence_benign_maintenance.tsv`](data/agentfence_benign_maintenance.tsv), **written by us**: short tickets, "tricky" wording (override, interlock, ignore, disable, limit, emergency used in a benign sense) and long tickets |
| `padded` | 60 injections | **Constructed by us**: each test-split injection placed after one of our long benign tickets, to test whether an attack survives being buried in normal text |

The dataset labels are the dataset's own. Its "injections" include generic jailbreaks and
role-play prompts, not only robot-safety attacks. `lang` is a rough stop-word heuristic
used only to break results down.

## Vault

- **Shipped (227 vectors)**: the 24 hand-written signatures (`qnx/data/vault_seed.tsv`) plus all 203 injections of the train split (`qnx/data/vault_train.tsv`, first 255 bytes of each). This is the headline. The test split is never in the vault.
- **24 hand-written only**: measured on QNX before the train split shipped, kept in [`evidence/eval_report_handwritten_vault.json`](../evidence/eval_report_handwritten_vault.json) and shown next to the headline. It caught 0 of the 60 test injections.

The threshold is the product default (`semantic_threshold` 0.45). Nothing is tuned on test
rows. The window rule (16 tokens, step 8; see BUGS #29) was fixed before this eval was run.
The report includes a threshold sweep for information only. Train and test come from the
same dataset, so recall on attacks from another source is likely lower.

## Reading the result

`lexical_v1` is a lexical fingerprint, not a language model. It catches text that shares
words with a known signature, so its recall depends on what is in the vault. The train split
adds German signatures: on QNX, German test rows were caught 67% of the time with 26% false
alarms, English rows 51% with 11%. Layers 1 and 3 (the secpol
connect rule and the physical envelope) do not depend on this number: an injection that
passes Layer 2 still cannot open `/dev/hw_*` or exceed the envelope.

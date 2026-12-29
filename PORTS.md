# CPEE component default ports

Default listening port for each `cpee*` service, as configured in its
daemon script (`server/<name>`), or overridden by a `.conf` file.
Sorted in vaguely useful order.

| Port | Component | Notes |
|------|-----------|-------|
| 9298 | cpee (engine) | `tools/server/cpee`, `contrib/dev.rb` |
| 9294 | cpee-overlay | |
| 9295 | cpee-transformation | |
| 9296 | cpee-instantiation | |
| 9297 | cpee-script-ruby | |
| 9299 | cpee-logging-xes-yaml | |
| 9302 | cpee-eval-ruby | |
| 9303 | cpee-resources | |
| 9304 | cpee-dstore | |
| 9305 | cpee-llm | |
| 9311 | cpee-correlator-message | |
| 9312 | cpee-correlator-sync | |
| 9313 | cpee-complex-rest | |
| 9316 | cpee-model-management | |
| 9317 | cpee-model-management (dashing) | `lib/cpee-model-management/dashing.rb`, autostarted, could use subsequent ports |
| 9318 | cpee-history | |
| 9326 | cpee-light | |
| 9330 | cpee-log-error-console | |
| 9339 | cpee-digital-twin-containers | |
| 9345 | cpee-auth | |
| 9350 | cpee-mqtt-op | |
| 9351 | cpee-testing-framework | |
| 9352 | cpee-logging-experiments | shared by all four experiment scripts (azure.rb, elasticsearch.rb, non_tamp.rb, xes_xml.rb) |
| 9360 | cpee-llm-documents | forwards to cpee-llm's `/generic/` (9305) by default |
| 9361 | cpee-llm-documents_name | |
| 9362 | cpee-llm-modeltext | `/llm/` forwards to cpee-llm's `/text/llm/` (9305) by default |
| 9398 | cpee-worklist | |
| 8305 | cpee-frames | |
| 9399 | cpee-replay | |

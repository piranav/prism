#!/bin/sh
set -eu

cd "$(dirname "$0")"
revision=20e94486a11e1dd94ddc601d63b0395a275fc592

if [ ! -d _upstream/.git ]; then
    git clone --no-checkout https://github.com/langchain-ai/agents-from-scratch.git _upstream
fi
if [ ! -f _upstream/tests/test_response.py ] || [ "$(git -C _upstream rev-parse HEAD)" != "$revision" ]; then
    git -C _upstream checkout --detach "$revision"
fi

python -m pip install -r requirements.txt

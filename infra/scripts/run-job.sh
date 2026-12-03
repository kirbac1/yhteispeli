#!/usr/bin/env bash
# Starts one execution of a Container Apps job and waits until it ends.
# Exits non-zero if it fails or runs past the timeout, after printing what it can of its logs.
#
#   infra/scripts/run-job.sh <resource-group> <job-name> [timeout-seconds]
#
# Needs a signed-in Azure CLI (azure/login in the workflow, az login locally).
set -euo pipefail

rg=${1:?resource group}
job=${2:?job name}
timeout=${3:-600}

execution=$(az containerapp job start --resource-group "$rg" --name "$job" --query "name || id" --output tsv)
execution=${execution##*/}
echo "Started $job, execution $execution"

deadline=$((SECONDS + timeout))
while true; do
  status=$(az containerapp job execution show --resource-group "$rg" --name "$job" \
    --job-execution-name "$execution" --query properties.status --output tsv)
  case "$status" in
    Succeeded)
      echo "$job finished: $status"
      exit 0
      ;;
    Failed | Stopped | Degraded)
      echo "::error::$job execution $execution ended as $status."
      break
      ;;
  esac
  if ((SECONDS > deadline)); then
    echo "::error::$job execution $execution was still $status after ${timeout}s."
    break
  fi
  echo "  $status..."
  sleep 10
done

# Best effort: the console log of the failed run (also in Log Analytics, a few minutes later,
# table ContainerAppConsoleLogs_CL, and in the portal under the job's execution history).
container=$(az containerapp job show --resource-group "$rg" --name "$job" \
  --query "properties.template.containers[0].name" --output tsv || true)
az containerapp job logs show --resource-group "$rg" --name "$job" \
  --execution "$execution" --container "$container" --tail 100 || true
exit 1

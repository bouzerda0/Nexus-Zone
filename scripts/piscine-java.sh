#!/usr/bin/env bash
set -euo pipefail

JAVA_IMAGE="${JAVA_RUNNER_IMAGE:-ghcr.io/01-edu/test-java:latest}"
RUNNER_MODE="${RUNNER_MODE:-auto}"
EXEC_TIMEOUT="${JAVA_RUNNER_TIMEOUT:-15}"
FAST_JVM_FLAGS="-XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m"
FAST_JAVAC_FLAGS="-J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m"

if [ -n "${JAVA_HOME:-}" ] && [ -d "${JAVA_HOME}/bin" ]; then
  export PATH="${JAVA_HOME}/bin:${PATH}"
fi

resolve_docker_host() {
  if [ -n "${DOCKER_HOST:-}" ]; then
    return 0
  fi
  local uid
  uid="$(id -u)"
  if [ "$uid" -gt 0 ] && [ -S "/run/user/${uid}/docker.sock" ]; then
    export DOCKER_HOST="unix:///run/user/${uid}/docker.sock"
    return 0
  fi
  if [ -S "/var/run/docker.sock" ]; then
    export DOCKER_HOST="unix:///var/run/docker.sock"
    return 0
  fi
  return 1
}

is_rootless_docker() {
  case "${DOCKER_HOST:-}" in
    */run/user/*|*rootless*) return 0 ;;
    *) return 1 ;;
  esac
}

selinux_mount_suffix() {
  if command -v getenforce >/dev/null 2>&1; then
    local mode
    mode="$(getenforce 2>/dev/null || true)"
    case "$mode" in
      Enforcing|Permissive) printf ",Z" ;;
    esac
  fi
}

ensure_docker_ready() {
  if ! command -v docker >/dev/null 2>&1; then
    return 1
  fi
  resolve_docker_host || true
  if docker info >/dev/null 2>&1; then
    return 0
  fi
  if [ "$(id -u)" -gt 0 ] && command -v systemctl >/dev/null 2>&1; then
    if systemctl --user start docker >/dev/null 2>&1; then
      resolve_docker_host || true
      if docker info >/dev/null 2>&1; then
        return 0
      fi
    fi
  fi
  return 1
}

detect_main_class() {
  local search_dir="$1"
  local f pkg cls
  while IFS= read -r f; do
    if grep -qE 'public[[:space:]]+static[[:space:]]+void[[:space:]]+main[[:space:]]*\(|static[[:space:]]+public[[:space:]]+void[[:space:]]+main[[:space:]]*\(' "$f"; then
      pkg="$(grep -m1 -E '^[[:space:]]*package[[:space:]]+[A-Za-z_][A-Za-z0-9_.]*[[:space:]]*;' "$f" | sed -E 's/^[[:space:]]*package[[:space:]]+([A-Za-z_][A-Za-z0-9_.]*)[[:space:]]*;.*/\1/' || true)"
      cls="$(basename "$f" .java)"
      if [ -n "$pkg" ]; then
        printf "%s.%s" "$pkg" "$cls"
      else
        printf "%s" "$cls"
      fi
      return 0
    fi
  done < <(find "$search_dir" -type f -name '*.java' | sort)
  return 1
}

run_local_java() {
  local target_path="$1"
  shift || true
  if ! command -v javac >/dev/null 2>&1 || ! command -v java >/dev/null 2>&1; then
    echo "Error: javac/java not found for local execution." >&2
    return 127
  fi

  local src_dir
  if [ -d "$target_path" ]; then
    src_dir="$(cd "$target_path" && pwd)"
  elif [ -f "$target_path" ]; then
    src_dir="$(cd "$(dirname "$target_path")" && pwd)"
  else
    echo "Error: path not found: $target_path" >&2
    return 2
  fi

  local out_dir
  out_dir="$(mktemp -d)"
  trap 'rm -rf "$out_dir"' RETURN

  local sources_file="${out_dir}/sources.txt"
  (
    cd "$src_dir"
    find . -type f -name '*.java' | sort | sed 's/"/\\"/g; s/^/"/; s/$/"/'
  ) > "$sources_file"
  if [ ! -s "$sources_file" ]; then
    echo "Error: no .java files found in $src_dir" >&2
    return 2
  fi

  local out_classes="${out_dir}/out"
  mkdir -p "$out_classes"
  set +e
  # shellcheck disable=SC2086
  (cd "$src_dir" && javac $FAST_JAVAC_FLAGS -encoding UTF-8 -d "$out_classes" @"$sources_file")
  local compile_status=$?
  set -e
  if [ "$compile_status" -ne 0 ]; then
    echo "[piscine-java] Compilation Error (exit code $compile_status)." >&2
    return 1
  fi

  local main_class
  if [ -f "$target_path" ]; then
    main_class="$(detect_main_class "$src_dir" || basename "$target_path" .java)"
  else
    main_class="$(detect_main_class "$src_dir" || true)"
  fi
  if [ -z "$main_class" ]; then
    echo "Error: could not detect a class with public static void main(String[] args)." >&2
    return 2
  fi

  set +e
  # shellcheck disable=SC2086
  java $FAST_JVM_FLAGS -cp "$out_classes" "$main_class" "$@" < /dev/null
  local run_status=$?
  set -e
  return "$run_status"
}

test_local_java() {
  local exercise_dir="$1"
  local exercise_name="${2:-$(basename "$(cd "$exercise_dir" && pwd)")}"
  if ! command -v javac >/dev/null 2>&1 || ! command -v java >/dev/null 2>&1; then
    echo "Error: javac/java not found for local test execution." >&2
    return 127
  fi

  local src_dir
  src_dir="$(cd "$exercise_dir" && pwd)"
  local cached_app="/tmp/nexus-oci-cache/java/rootfs/app"
  local test_dir="${JAVA_TESTS_DIR:-}"
  if [ -z "$test_dir" ] && [ -d "./tests/${exercise_name}_test" ]; then
    test_dir="$(pwd)/tests/${exercise_name}_test"
  elif [ -z "$test_dir" ] && [ -d "${cached_app}/tests/${exercise_name}_test" ]; then
    test_dir="${cached_app}/tests/${exercise_name}_test"
  fi

  if [ -z "$test_dir" ] || [ ! -d "$test_dir" ]; then
    echo "Error: local test suite for '${exercise_name}' not found (set JAVA_TESTS_DIR or use Docker)." >&2
    return 2
  fi

  local out_dir
  out_dir="$(mktemp -d)"
  trap 'rm -rf "$out_dir"' RETURN
  local out_classes="${out_dir}/out"
  mkdir -p "$out_classes"

  local cp_entries="$out_classes"
  local jars_only=""
  if [ -n "${JAVA_TEST_CLASSPATH:-}" ]; then
    jars_only="${JAVA_TEST_CLASSPATH}"
    cp_entries="${cp_entries}:${jars_only}"
  elif [ -n "${JUNIT_PLATFORM_CONSOLE_JAR:-}" ]; then
    jars_only="${JUNIT_PLATFORM_CONSOLE_JAR}"
    cp_entries="${cp_entries}:${jars_only}"
  elif [ -d "${cached_app}/tests_utility" ]; then
    local jar_list
    jar_list="$(find "${cached_app}/tests_utility" -type f -name '*.jar' | grep -E 'junit|assertj|opentest4j|apiguardian|byte-buddy' | sort | tr '\n' ':' || true)"
    jars_only="${jar_list%:}"
    if [ -n "$jars_only" ]; then
      cp_entries="${cp_entries}:${jars_only}"
    fi
  fi

  local sources_file="${out_dir}/test-sources.txt"
  find "$src_dir" -type f -name '*.java' | sort | sed 's/"/\\"/g; s/^/"/; s/$/"/' > "$sources_file"
  find "$test_dir" -type f -name '*.java' | sort | sed 's/"/\\"/g; s/^/"/; s/$/"/' >> "$sources_file"

  local uses_runner_main=0
  local harness_cache="/tmp/nexus-local-java-harness"
  if [ -z "${JUNIT_PLATFORM_CONSOLE_JAR:-}" ] && [ -z "${JAVA_TEST_CLASSPATH:-}" ] && [ -f "${cached_app}/tests/TestRunnerMain.java" ]; then
    uses_runner_main=1
    if [ ! -f "${harness_cache}/TestRunnerMain.class" ]; then
      mkdir -p "$harness_cache"
      local harness_srcs=("${cached_app}/tests/TestRunnerMain.java")
      if [ -f "${cached_app}/tests/StopAfterFailureExtension.java" ]; then
        harness_srcs+=("${cached_app}/tests/StopAfterFailureExtension.java")
      fi
      # shellcheck disable=SC2086
      javac $FAST_JAVAC_FLAGS -encoding UTF-8 -d "$harness_cache" ${jars_only:+-cp "$jars_only"} "${harness_srcs[@]}"
    fi
    cp_entries="${out_classes}:${harness_cache}${jars_only:+:$jars_only}"
  fi

  set +e
  # shellcheck disable=SC2086
  javac $FAST_JAVAC_FLAGS -encoding UTF-8 -d "$out_classes" -cp "$cp_entries" @"$sources_file"
  local compile_status=$?
  set -e
  if [ "$compile_status" -ne 0 ]; then
    echo "[piscine-java] Compilation Error (exit code $compile_status)." >&2
    return 1
  fi

  local test_class="${exercise_name}Test"
  set +e
  if [ "$uses_runner_main" -eq 1 ]; then
    printf "142" > "${out_classes}/.exit"
    # shellcheck disable=SC2086
    (cd "$out_classes" && EXERCISE="$exercise_name" java $FAST_JVM_FLAGS -cp "$cp_entries" TestRunnerMain --select-class "$test_class" < /dev/null)
    local rc=$?
    set -e
    [ "$rc" -eq 142 ] && return 0
    return 1
  elif [ -n "${JUNIT_PLATFORM_CONSOLE_JAR:-}" ]; then
    # shellcheck disable=SC2086
    java $FAST_JVM_FLAGS -jar "$JUNIT_PLATFORM_CONSOLE_JAR" --class-path "$cp_entries" --select-class "$test_class" --disable-banner < /dev/null
  else
    # shellcheck disable=SC2086
    java $FAST_JVM_FLAGS -cp "$cp_entries" "$test_class" < /dev/null
  fi
  local test_status=$?
  set -e
  return "$test_status"
}

docker_pull_flag() {
  if docker image inspect "$JAVA_IMAGE" >/dev/null 2>&1; then
    printf "%s" "--pull=never"
  fi
}

run_docker_java() {
  local target_path="$1"
  shift || true
  local src_dir
  if [ -d "$target_path" ]; then
    src_dir="$(cd "$target_path" && pwd)"
  elif [ -f "$target_path" ]; then
    src_dir="$(cd "$(dirname "$target_path")" && pwd)"
  else
    echo "Error: path not found: $target_path" >&2
    return 2
  fi

  local main_class
  main_class="$(detect_main_class "$src_dir" || true)"
  if [ -z "$main_class" ]; then
    echo "Error: could not detect a class with public static void main(String[] args)." >&2
    return 2
  fi

  local z_flag pull_flag
  z_flag="$(selinux_mount_suffix)"
  pull_flag="$(docker_pull_flag || true)"
  local -a user_flag=()
  if ! is_rootless_docker; then
    user_flag=(--user "$(id -u):$(id -g)")
  fi

  local cname="nexus-cli-run-$$-$(date +%s)"
  trap 'docker rm -f "$cname" >/dev/null 2>&1 || true' RETURN

  timeout --signal=KILL "${EXEC_TIMEOUT}" \
    docker run --rm --init ${pull_flag:+"$pull_flag"} --name "$cname" \
    --network=none \
    --read-only \
    --cap-drop=ALL \
    --security-opt=no-new-privileges \
    ${user_flag[@]+"${user_flag[@]}"} \
    --workdir /jail \
    --tmpfs /jail:rw,exec,nosuid,nodev,size=512m \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=128m \
    -v "${src_dir}:/jail/student:ro${z_flag}" \
    --entrypoint /bin/sh \
    "$JAVA_IMAGE" \
    -c 'set -eu; MAIN_CLASS="$1"; shift; mkdir -p /jail/out /jail/.tmp; find /jail/student -type f -name "*.java" | sort > /jail/.sources; javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d /jail/out @/jail/.sources; exec java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m -Djava.io.tmpdir=/jail/.tmp -cp /jail/out "$MAIN_CLASS" "$@" < /dev/null' \
    nexus-java-run "$main_class" "$@"
}

test_docker_java() {
  local exercise_dir="$1"
  local exercise_name="${2:-$(basename "$(cd "$exercise_dir" && pwd)")}"
  local abs_dir
  abs_dir="$(cd "$exercise_dir" && pwd)"
  local staging
  staging="$(mktemp -d)"
  local cname="nexus-cli-test-$$-$(date +%s)"
  trap 'docker rm -f "$cname" >/dev/null 2>&1 || true; rm -rf "$staging"' RETURN
  mkdir -p "${staging}/${exercise_name}"
  cp -rf "${abs_dir}/." "${staging}/${exercise_name}/"

  local z_flag pull_flag
  z_flag="$(selinux_mount_suffix)"
  pull_flag="$(docker_pull_flag || true)"
  local -a user_flag=()
  if ! is_rootless_docker; then
    user_flag=(--user 1000:1000)
  fi

  timeout --signal=KILL "${EXEC_TIMEOUT}" \
    docker run --rm --init ${pull_flag:+"$pull_flag"} --name "$cname" \
    --network=none \
    --read-only \
    --cap-drop=ALL \
    --security-opt=no-new-privileges \
    ${user_flag[@]+"${user_flag[@]}"} \
    --workdir /jail \
    --tmpfs /jail:rw,exec,nosuid,nodev,size=512m \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=128m \
    -v "${staging}:/jail/student:ro${z_flag}" \
    -e "EXERCISE=${exercise_name}" \
    -e "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/jail/.tmp" \
    --entrypoint /bin/sh \
    "$JAVA_IMAGE" \
    -c 'set -eu; EXERCISE="$1"; mkdir -p /jail/out /jail/.tmp /jail/harness; JARS=$(find /app/tests_utility -type f -name "*.jar" | grep -E "junit|assertj|opentest4j|apiguardian|byte-buddy" | sort | tr "\n" ":"); JARS="${JARS%:}"; HSRCS="/app/tests/TestRunnerMain.java"; [ -f /app/tests/StopAfterFailureExtension.java ] && HSRCS="$HSRCS /app/tests/StopAfterFailureExtension.java"; javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d /jail/harness ${JARS:+-cp "$JARS"} $HSRCS; find "/jail/student/$EXERCISE" -type f -name "*.java" | sort > /jail/.sources; find "/app/tests/${EXERCISE}_test" -type f -name "*.java" | sort >> /jail/.sources; CP="/jail/out:/jail/harness${JARS:+:$JARS}"; javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d /jail/out -cp "$CP" @/jail/.sources; printf "142" > /jail/.exit; cd /jail; set +e; EXERCISE="$EXERCISE" java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m -Djava.io.tmpdir=/jail/.tmp -cp "$CP" TestRunnerMain --select-class "${EXERCISE}Test" < /dev/null; RC=$?; [ "$RC" -eq 142 ] && exit 0; exit 1' \
    nexus-java-test "$exercise_name"
}

cmd="${1:-doctor}"
shift || true

case "$cmd" in
  doctor)
    echo "=== Java Environment ==="
    if command -v javac >/dev/null 2>&1; then javac -version 2>&1; else echo "javac: not found"; fi
    if command -v java >/dev/null 2>&1; then java -version 2>&1 | head -n 2; else echo "java: not found"; fi
    echo "=== Docker Environment ==="
    echo "UID=$(id -u) DOCKER_HOST=${DOCKER_HOST:-<unset>}"
    if ensure_docker_ready; then
      echo "Docker ready (DOCKER_HOST=${DOCKER_HOST:-default}, rootless=$(is_rootless_docker && echo yes || echo no))"
      docker info --format 'ServerVersion={{.ServerVersion}} SecurityOptions={{.SecurityOptions}}' 2>&1 || true
    else
      echo "Docker unavailable. To start rootless Docker: systemctl --user start docker && export DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock"
      echo "Or run locally with: RUNNER_MODE=local $0 run <path>"
    fi
    echo "=== SELinux ==="
    if command -v getenforce >/dev/null 2>&1; then getenforce; else echo "getenforce: not installed"; fi
    ;;
  run)
    if [ $# -lt 1 ]; then
      echo "Usage: $0 run <exercise-dir-or-java-file> [args...]" >&2
      exit 2
    fi
    if [ "$RUNNER_MODE" = "local" ]; then
      run_local_java "$@"
    elif ensure_docker_ready; then
      run_docker_java "$@"
    else
      echo "[piscine-java] Docker unavailable, falling back to local JDK..." >&2
      run_local_java "$@"
    fi
    ;;
  test)
    if [ $# -lt 1 ]; then
      echo "Usage: $0 test <exercise-dir> [ExerciseSlug]" >&2
      exit 2
    fi
    if [ "$RUNNER_MODE" = "local" ]; then
      test_local_java "$@"
    elif ensure_docker_ready; then
      test_docker_java "$@"
    else
      echo "[piscine-java] Docker unavailable, falling back to local JDK tests..." >&2
      test_local_java "$@"
    fi
    ;;
  *)
    echo "Usage: $0 {doctor|run|test} ..." >&2
    exit 2
    ;;
esac

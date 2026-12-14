"""Put a session's record back into the Colab CLI's store.

The CLI drops its record of a session when the machine answers a command with 404 or 401
(`colab exec`: "appears to be lost (404/401). Cleaning up."). It does so on the machine's word
alone: when Colab still has the machine assigned, the machine goes on costing compute units, is
listed under no name (`[?]`) and no command of the CLI reaches it any more. The panel then runs
this, with the Python that has the CLI:

    python3 -c <this file> <name> <endpoint> <oauth2|adc>

The record is built as `colab new` builds it, from the assignment Colab lists, with the proxy
address and token of that assignment (as the CLI's own get_session takes a new token). It has no
kernel yet: the next command starts one.

Exit status: 0 adopted, 3 Colab does not list the machine (any more), anything else an error.
"""
import os
import sys


def adopt(state, name, endpoint):
    """Give the CLI's `state` a record `name` for the assigned machine `endpoint`.

    False when Colab does not list that machine: there is nothing to adopt.
    """
    from colab_cli.common import _apply_proxy_info
    from colab_cli.state import SessionState

    found = next((a for a in state.client.list_assignments() if a.endpoint == endpoint), None)
    if found is None:
        return False
    session = SessionState(
        name=name,
        token="",
        url="",
        endpoint=endpoint,
        # the words `colab new` stores and `colab sessions` prints for a listed assignment
        variant=found.variant.name,
        accelerator=found.accelerator.value,
        machine_shape=found.machine_shape.name,
    )
    _apply_proxy_info(session, found.runtime_proxy_info)
    state.store.add(session)
    state.history.log_event(name, "session_adopted", {"endpoint": endpoint})
    return True


def main(argv):
    if len(argv) != 3:
        print("usage: adopt.py <name> <endpoint> <oauth2|adc>", file=sys.stderr)
        return 2
    name, endpoint, auth = argv
    from colab_cli.auth import AuthProvider
    from colab_cli.common import state

    # what the CLI's own start sets from its flags and environment
    state.auth_provider = AuthProvider(auth)
    flag = os.environ.get("COLAB_CLI_PUBLIC_API", "").strip().lower()
    if flag:
        state.use_public_api = flag in ("1", "true", "t", "yes", "y", "on")
    if not adopt(state, name, endpoint):
        print("the machine is not assigned any more")
        return 3
    print("adopted")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

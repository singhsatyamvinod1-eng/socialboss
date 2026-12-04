"""Expected workflow failures with actionable messages."""


class WorkflowError(RuntimeError):
    """A browser workflow could not reach its expected state."""

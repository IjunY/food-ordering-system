from enum import Enum


class GroupStatus(Enum):
    OPEN = "open"  # members can join and change what they order
    SUBMITTED = "submitted"  # the host checked out: it is now an order (order_id)
    CANCELLED = "cancelled"  # the host called it off before checking out

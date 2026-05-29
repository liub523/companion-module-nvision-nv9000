## NVISION NV9000 Router Control

This module allows you to control an NVISION NV9000 routing system using the NVISION Ethernet Protocol (EECP).

### Configuration

- **Target IP**: The IP address of the NV9000 system
- **Target Port**: TCP port for control (default: 9193)
- **User ID**: Your NV9000 user ID (required for switch and LPR operations)

### Actions

**Take Source to Destination**
Routes a source device to a destination device on a specific virtual level.

**Take Input to Output**
Routes a physical input port to a physical output port.

**Lock/Protect/Release Device**
Performs lock, protect, or release operations on device levels.

**Lock/Protect/Release Port**
Performs lock, protect, or release operations on physical ports.

**Execute System Salvo**
Executes a predefined salvo (preset routing configuration).

**Get Destination Status**
Retrieves the current source routed to a destination.

**Get Physical Crosspoint Status**
Retrieves the current input routed to a physical output.

**Register for Changes**
Registers to receive asynchronous updates when device or port status changes.

**Get Mnemonics**
Retrieves device names and IDs from the NV9000 database.

**Get Preset**
Retrieves possible routing levels between a source and destination.

### Variables

- `connection_status`: Current TCP connection status

### Notes

- The NV9000 protocol uses TCP port 9193 by default.
- Protocol responses may arrive out of order; sequence numbers are used for matching.
- The module will automatically reconnect if the connection is lost.

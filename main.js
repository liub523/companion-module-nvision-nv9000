const { InstanceBase, runEntrypoint, InstanceStatus } = require('@companion-module/base')

const PROTOCOL_ID = 0x0000000E
const PORT = 9193

const COMMANDS = {
	TAKE_SOURCE_TO_DEST: 0x00003000,
	GET_DEST_STATUS: 0x00003006,
	GET_PHYSICAL_STATUS: 0x00003007,
}

const RESPONSES = {
	ERROR: 0x80000000,
	DEVICE_TAKE: 0x80003000,
	DEVICE_CROSSPOINT_STATUS: 0x80003006,
	PHYSICAL_CROSSPOINT_STATUS: 0x80003007,
}

class NV9000Instance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.socket = null
		this.seqNum = 1
		this.pendingResponses = new Map()
	}

	async init(config) {
		this.config = config
		this.updateStatus(InstanceStatus.Connecting)
		this.initActions()
		this.initFeedbacks()
		this.initVariables()
		this.connect()
	}

	async destroy() {
		if (this.socket) {
			this.socket.destroy()
			this.socket = null
		}
	}

	async configUpdated(config) {
		this.config = config
		if (this.socket) {
			this.socket.destroy()
			this.socket = null
		}
		this.connect()
	}

	getConfigFields() {
		return [
			{
				type: 'textinput',
				id: 'host',
				label: 'Target IP',
				width: 8,
				regex: '/^((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)(\\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)){3})$/',
				required: true,
			},
			{
				type: 'number',
				id: 'port',
				label: 'Target Port',
				width: 4,
				min: 1,
				max: 65535,
				default: PORT,
				required: true,
			},
			{
				type: 'number',
				id: 'userId',
				label: 'User ID',
				width: 4,
				min: 0,
				max: 0xFFFFFFFF,
				default: 0,
				tooltip: 'NV9000 User ID or client IP as 32-bit integer',
			},
		]
	}

	connect() {
		if (!this.config.host) {
			this.updateStatus(InstanceStatus.BadConfig, 'Missing host')
			return
		}

		const net = require('net')
		this.socket = new net.Socket()

		this.socket.on('connect', () => {
			this.updateStatus(InstanceStatus.Ok)
			this.setVariableValues({ connection_status: 'Connected' })
			this.log('info', `Connected to NV9000 at ${this.config.host}:${this.config.port || PORT}`)
		})

		this.socket.on('data', (data) => {
			this.handleResponse(data)
		})

		this.socket.on('error', (err) => {
			this.updateStatus(InstanceStatus.ConnectionFailure, err.message)
			this.log('error', `Socket error: ${err.message}`)
		})

		this.socket.on('close', () => {
			this.updateStatus(InstanceStatus.Disconnected)
			this.setVariableValues({ connection_status: 'Disconnected' })
			this.socket = null
			setTimeout(() => this.connect(), 5000)
		})

		this.socket.connect(this.config.port || PORT, this.config.host)
	}

	buildHeader(command, dataLength) {
		const buf = Buffer.alloc(16)
		buf.writeUInt32BE(PROTOCOL_ID, 0)
		buf.writeUInt32BE(this.seqNum++, 4)
		buf.writeUInt32BE(16 + dataLength, 8)
		buf.writeUInt32BE(command, 12)
		return buf
	}

	sendMessage(command, data) {
		if (!this.socket || this.socket.destroyed) {
			this.log('warn', 'Not connected to NV9000')
			return Promise.reject(new Error('Not connected'))
		}

		const header = this.buildHeader(command, data.length)
		const message = Buffer.concat([header, data])

		return new Promise((resolve, reject) => {
			const seqNum = this.seqNum - 1
			this.pendingResponses.set(seqNum, {
				resolve,
				reject,
				timeout: setTimeout(() => {
					this.pendingResponses.delete(seqNum)
					reject(new Error('Response timeout'))
				}, 5000)
			})
			this.socket.write(message)
		})
	}

	handleResponse(data) {
		let offset = 0
		while (offset + 16 <= data.length) {
			const protocolId = data.readUInt32BE(offset)
			if (protocolId !== PROTOCOL_ID) {
				offset += 4
				continue
			}

			const seqNum = data.readUInt32BE(offset + 4)
			const byteCount = data.readUInt32BE(offset + 8)
			const command = data.readUInt32BE(offset + 12)

			if (offset + byteCount > data.length) break

			const responseData = data.slice(offset + 16, offset + byteCount)
			this.processResponse(command, seqNum, responseData)
			offset += byteCount
		}
	}

	processResponse(command, seqNum, data) {
		const pending = this.pendingResponses.get(seqNum)
		if (pending) {
			clearTimeout(pending.timeout)
			this.pendingResponses.delete(seqNum)
			pending.resolve({ command, seqNum, data })
		}
	}

	initActions() {
		this.setActionDefinitions({
			select_destination: {
				name: 'Select Destination',
				options: [
					{
						type: 'number',
						id: 'destId',
						label: 'Destination Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
				],
				callback: async (action) => {
					await this.setVariableValues({ selected_dest: action.options.destId })
					this.log('info', `Selected Destination: ${action.options.destId}`)
					this.checkFeedbacks('destSelected')
				},
			},
			select_source: {
				name: 'Select Source',
				options: [
					{
						type: 'number',
						id: 'srcId',
						label: 'Source Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
				],
				callback: async (action) => {
					await this.setVariableValues({ selected_source: action.options.srcId })
					this.log('info', `Selected Source: ${action.options.srcId}`)
					this.checkFeedbacks('srcSelected')
				},
			},
			take: {
				name: 'Take (Execute Route)',
				options: [
					{
						type: 'number',
						id: 'levelId',
						label: 'Virtual Level ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						tooltip: 'Usually 0 for single-level devices',
					},
				],
				callback: async (action) => {
					const variables = await this.getVariableValues()
					const destId = parseInt(variables.selected_dest || 0)
					const srcId = parseInt(variables.selected_source || 0)
					const levelId = action.options.levelId

					if (destId === 0) {
						this.log('warn', 'No destination selected!')
						return
					}
					if (srcId === 0) {
						this.log('warn', 'No source selected!')
						return
					}

					this.log('info', `Taking Source ${srcId} to Destination ${destId} (Level ${levelId})`)
					await this.takeSourceToDest(destId, levelId, srcId, levelId)
				},
			},
			quick_take: {
				name: 'Quick Take (Direct)',
				options: [
					{
						type: 'number',
						id: 'destId',
						label: 'Destination Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
					{
						type: 'number',
						id: 'srcId',
						label: 'Source Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
					{
						type: 'number',
						id: 'levelId',
						label: 'Virtual Level ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
					},
				],
				callback: async (action) => {
					const { destId, srcId, levelId } = action.options
					await this.takeSourceToDest(destId, levelId, srcId, levelId)
				},
			},
		})
	}

	initFeedbacks() {
		this.setFeedbackDefinitions({
			destSelected: {
				type: 'boolean',
				name: 'Destination Selected',
				description: 'Check if a specific destination is currently selected',
				options: [
					{
						type: 'number',
						id: 'destId',
						label: 'Destination Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
				],
				callback: async (feedback) => {
					const variables = await this.getVariableValues()
					return parseInt(variables.selected_dest || 0) === feedback.options.destId
				},
			},
			srcSelected: {
				type: 'boolean',
				name: 'Source Selected',
				description: 'Check if a specific source is currently selected',
				options: [
					{
						type: 'number',
						id: 'srcId',
						label: 'Source Device ID',
						min: 0,
						max: 0xFFFFFFFF,
						default: 0,
						required: true,
					},
				],
				callback: async (feedback) => {
					const variables = await this.getVariableValues()
					return parseInt(variables.selected_source || 0) === feedback.options.srcId
				},
			},
		})
	}

	initVariables() {
		this.setVariableDefinitions([
			{ variableId: 'connection_status', name: 'Connection Status' },
			{ variableId: 'selected_dest', name: 'Selected Destination' },
			{ variableId: 'selected_source', name: 'Selected Source' },
		])
		this.setVariableValues({
			connection_status: 'Disconnected',
			selected_dest: 0,
			selected_source: 0,
		})
	}

	async takeSourceToDest(destDeviceId, destLevelId, srcDeviceId, srcLevelId) {
		const data = Buffer.alloc(28)
		data.writeUInt32BE(this.config.userId || 0, 0)
		data.writeUInt32BE(destDeviceId, 4)
		data.writeUInt32BE(1, 8)
		data.writeUInt32BE(destLevelId, 12)
		data.writeUInt32BE(srcDeviceId, 16)
		data.writeUInt32BE(srcLevelId, 20)
		data.writeUInt32BE(0, 24)
		return this.sendMessage(COMMANDS.TAKE_SOURCE_TO_DEST, data)
	}
}

runEntrypoint(NV9000Instance, [])

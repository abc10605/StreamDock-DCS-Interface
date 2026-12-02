-- Adapted from enertial/streamdeck-dcs-interface bin/extract_clickabledata.lua (GPL-3.0).
-- Caller defines the globals: dcs_install_path, module_name (Mods\aircraft folder), optional aircraft_type.
-- Returns one string: rows separated by "\n", fields by "\t":
--   device, device_id, command_id, element, class, arg, arg_value, arg_lim_min, arg_lim_max, hint, crew

class_type =
{
	NULL   = 0,
	BTN    = 1,
	TUMB   = 2,
	SNGBTN = 3,
	LEV    = 4
}

-- DCS-provided functions that do not exist in this environment.
function get_aircraft_type()
	return aircraft_type or module_name
end
function get_option_value(x)
	return nil
end
-- Heatblur F-14 paths.lua calls this; the BU variant shares the F14 base folder.
function get_sim_plugin_path(name)
	return dcs_install_path .. [[\Mods\aircraft\F14]]
end

-- Relative dofile calls from module scripts are resolved against the DCS install directory.
call_dofile = dofile
function inspect_and_dofile(path)
	-- plain find: the install path may contain pattern characters such as "(x86)" or "-"
	if string.find(path, dcs_install_path, 1, true) then
		call_dofile(path)
	else
		call_dofile(dcs_install_path .. path)
	end
end
dofile = inspect_and_dofile

function get_device_name(device_id)
	local device_name = ""
	if type(devices) ~= "table" then return device_name end
	for device, id in pairs(devices) do
		if id == device_id then
			device_name = device
		end
	end
	return device_name
end

local class_labels = { [0] = "NULL", [1] = "BTN", [2] = "TUMB", [3] = "SNGBTN", [4] = "LEV" }

function get_index_value(tbl, index)
	if tbl ~= nil and type(tbl) == "table" then
		local value = tbl[index]
		if value ~= nil then
			return value
		end
	end
	return ""
end

local function clean(value)
	return (tostring(value):gsub("[\t\r\n]", " "))
end

function collect_element_attributes(elements)
	local collected = {}
	local count = 0
	for element_id, element in pairs(elements) do
		local hint = element.hint or ""
		local classes = element.class or {}
		local args = element.arg
		local arg_values = element.arg_value
		local arg_lims = element.arg_lim
		local device_field = element.device
		local command_ids = element.action

		-- crew_member_access: seats that can click this element (two-seaters), e.g. {0,1}
		local crew_text = ""
		if type(element.crew_member_access) == "table" then
			local parts = {}
			for _, member in ipairs(element.crew_member_access) do
				parts[#parts + 1] = tostring(member)
			end
			crew_text = table.concat(parts, "+")
		end

		for idx, class in pairs(classes) do
			local device_id = device_field
			if type(device_field) == "table" then
				device_id = device_field[idx] or device_field[1]
			end
			local device_name = get_device_name(device_id)
			local arg_lim = get_index_value(arg_lims, idx)
			local arg_lim1, arg_lim2 = "", ""
			if type(arg_lim) == "table" then
				arg_lim1 = arg_lim[1]
				arg_lim2 = arg_lim[2]
				-- nested limits (found in JF-17)
				if type(arg_lim1) == "table" then
					arg_lim = arg_lim1
					arg_lim1 = arg_lim[1]
					arg_lim2 = arg_lim[2]
				end
			elseif type(arg_lim) == "number" then
				arg_lim1 = arg_lim
			end
			count = count + 1
			collected[count] = table.concat({
				clean(device_name), clean(device_id or ""), clean(get_index_value(command_ids, idx)), clean(element_id),
				class_labels[class] or "", clean(get_index_value(args, idx)), clean(get_index_value(arg_values, idx)),
				clean(arg_lim1 or ""), clean(arg_lim2 or ""), clean(hint), crew_text
			}, "\t")
		end
	end
	return collected
end

function load_module(name)
	LockOn_Options = {}

	-- multi-version modules keep their scripts in odd places
	if string.match(name, "C-101") then
		LockOn_Options.script_path = dcs_install_path .. [[\Mods\aircraft\C-101\Cockpit\]] .. name .. [[\]]
	elseif string.match(name, "L-39") then
		L_39ZA = string.match(name, "L-39ZA")
		LockOn_Options.script_path = dcs_install_path .. [[\Mods\aircraft\L-39C\Cockpit\]]
		dofile(LockOn_Options.script_path .. "devices.lua")
	else
		LockOn_Options.script_path = dcs_install_path .. [[\Mods\aircraft\]] .. name .. [[\Cockpit\]]
	end

	local script_to_run = loadfile(LockOn_Options.script_path .. "clickabledata.lua")
	if script_to_run == nil then
		local failed_script_path = LockOn_Options.script_path
		LockOn_Options.script_path = LockOn_Options.script_path .. [[Scripts\]]
		script_to_run = loadfile(LockOn_Options.script_path .. "clickabledata.lua")
		if script_to_run == nil then
			error("Could not find clickabledata.lua from " .. failed_script_path .. " or " .. LockOn_Options.script_path ..
				" (or file found but contains syntax errors)", 2)
		end
	end

	script_to_run()

	if type(elements) ~= "table" then
		error("This module has no clickable cockpit data (clickabledata.lua defines no 'elements' table)", 0)
	end
	return collect_element_attributes(elements)
end

return table.concat(load_module(module_name), "\n")

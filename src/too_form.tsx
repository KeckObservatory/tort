import { Tooltip, TextField, Stack, Box, Typography, FormControl, FormHelperText, InputLabel, Select, MenuItem, Button } from '@mui/material';
import { StyledPaper } from './App';
import { useEffect, useState } from 'react';
import { BASE_TOO } from './config';
import { DayjsDatePicker } from './schedule_panel';
import { delete_too_request, get_too_items, get_too_requests, submit_too_cancel, submit_too_request, 
    type ActionType, type InstrumentStatusResponse, type InterruptType, type ScheduleItem, type TooWindow, type TooRequest, type TooItem } from './api/api_root';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { TimeField } from '@mui/x-date-pickers/TimeField';
import dayjs from 'dayjs';
import { TooInterruptDialogButton } from './too_interrupt_dialog';
import { useSnackbar } from './snackbar';

interface StartTimePickerProps {
    time: string;
    date: dayjs.Dayjs;
    setTime: (time: string) => void;
    disabled?: boolean;
}

export default function StartTimePicker({ date, time, setTime, disabled }: StartTimePickerProps) {
    const [hour, minute] = time ? time.split(':').map(Number) : [0, 0];
    return (
        <LocalizationProvider dateAdapter={AdapterDayjs}>
            <TimeField label="Observing Start Time (UT)"
                disabled={disabled}
                value={date.set('hour', hour).set('minute', minute)}
                format="HH:mm"
                helperText=' ' // reserve helper-text space so the row stays level
                onChange={(newValue) => newValue && setTime(newValue.format('HH:mm:ss'))} />
        </LocalizationProvider>
    );
}

const to_lower_case_keys = (obj: TooRequest) => {
    return Object.fromEntries(
        Object.entries(obj).map(([key, value]) => [
            key.toLowerCase(),
            value,
        ])
    );
}


const DAY_MIN = 24 * 60;
const DURATION_RE = /^\d{1,2}:[0-5]\d:[0-5]\d$/; // H:MM:SS
const HST_NOON_UT_MIN = 22 * 60; // noon HST = 22:00 UT

const to_minutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + (m || 0);
}

// Minutes since noon HST (22:00 UT), so a night that wraps past 00:00 UT is a monotonic range.
const night_minutes = (utMinutes: number) => (utMinutes - HST_NOON_UT_MIN + 2 * DAY_MIN) % DAY_MIN;

// The scheduled program the ToO would interrupt: the one on the instrument's telescope
// whose schedule block contains the requested start time on the observing date (HST).
// Schedule StartTime/EndTime and the ToO start time are both UT.
const find_interrupted_program = (
    schedule: ScheduleItem[],
    instrumentsStatusResp: InstrumentStatusResponse,
    instrument: string,
    obsdate: string,
    starttimeUT: string,
): ScheduleItem | undefined => {
    if (!instrument || !obsdate || !starttimeUT) return undefined;
    const telNr = (instrumentsStatusResp[instrument] ?? Object.values(instrumentsStatusResp)
        .find(s => s.Instrument?.toUpperCase() === instrument.toUpperCase()))?.TelNr;
    const start = night_minutes(to_minutes(starttimeUT));
    return schedule.find(item => {
        if (dayjs(item.Date).format('YYYY-MM-DD') !== obsdate) return false;
        const onTelescope = telNr !== undefined
            ? String(item.TelNr) === String(telNr)
            : item.Instrument?.toUpperCase().startsWith(instrument.toUpperCase());
        if (!onTelescope || !item.StartTime || !item.EndTime) return false;
        const blockStart = night_minutes(to_minutes(item.StartTime));
        const blockEnd = night_minutes(to_minutes(item.EndTime)) || DAY_MIN;
        return blockStart <= start && start < blockEnd;
    });
}

// Whether a program's InstrumentList (e.g. "KCWI LRIS") covers a readiness-table instrument key (e.g. "LRIS-ADC").
const program_allows_instrument = (tooItem: TooItem | null, instrumentsStatusResp: InstrumentStatusResponse, instrument: string) => {
    const names = new Set((tooItem?.InstrumentList ?? '').split(/[\s,]+/).filter(Boolean).map(name => name.toUpperCase()));
    const base = instrumentsStatusResp[instrument]?.Instrument;
    return names.has(instrument.toUpperCase()) || (!!base && names.has(base.toUpperCase()));
}

export interface Props {
    semester: string;
    obsid: string;
    schedule: ScheduleItem[];
    instrumentsStatusResp: InstrumentStatusResponse;
    setTooWindow: (tooWindow: TooWindow | null) => void;
    date: any;
    setDate: (date: dayjs.Dayjs) => void;
    userinfo: any;
}


const INTERRUPT_TYPES: InterruptType[] = ['partner', 'institution'];
const FLEXIBILITY_OPTIONS: string[] = ['+/- 0:00:00', '+/- 1:00:00', '+/- 2:00:00', '+/- 3:00:00', '+/- 4:00:00'];
const OBSERVER_LOCATIONS: string[] = ['Remote', 'HQ'];

export const TooForm = (props: Props) => {
    const { semester, obsid, schedule, instrumentsStatusResp, setTooWindow, date, setDate, userinfo } = props;
    const [tooItems, setTooItems] = useState<TooItem[]>([]);
    const [tooRequests, setTooRequests] = useState<TooRequest[]>([]);
    const [selectedTooItem, setSelectedTooItem] = useState<TooItem | null>(null);

    const { notifyError, notifySuccess } = useSnackbar();

    // Fields identifying who is submitting; kept in sync with the logged-in user and semester.
    const identity_fields = () => ({
        semester: semester,
        submitterid: obsid,
        username: userinfo?.username || '',
        skipsubmitwarnings: 1,
    });

    // A blank ToO; used on load and when the form is cleared.
    const new_too_request = (): TooRequest => ({
        ...(BASE_TOO as TooRequest),
        ...identity_fields(),
        projcode: '',
        piid: selectedTooItem?.PiId || 0,
        obsdate: date.format('YYYY-MM-DD'),
        starttime: new Date().toISOString().slice(11, 19), // current time in UT (HH:mm:ss)
        instrconfigs: [],
        action: 'draft',
    });

    const [tooRequest, setTooRequest] = useState<TooRequest>(new_too_request())
    const [tooSavedTrigger, setTooSavedTrigger] = useState(0);

    useEffect(() => {
        setTooRequest(prevTooRequest => ({ ...prevTooRequest, ...identity_fields() }));
    }, [semester, obsid, userinfo]);

    // The observing date picker drives the ToO's observing date.
    useEffect(() => {
        const obsdate = date.format('YYYY-MM-DD');
        setTooRequest(prevTooRequest => prevTooRequest.obsdate === obsdate ? prevTooRequest : { ...prevTooRequest, obsdate });
        setTooRequest(prevTooRequest => prevTooRequest.obsdate === obsdate ? prevTooRequest : { ...prevTooRequest, obsdate });
    }, [date]);

    // Selecting a program sets the ToO's program code, and clears the instrument if the new program doesn't allow it.
    const select_program = (tooItem: TooItem | null) => {
        setSelectedTooItem(tooItem);
        setTooRequest(prevTooRequest => {
            const allowed = !prevTooRequest.instrument || program_allows_instrument(tooItem, instrumentsStatusResp, prevTooRequest.instrument);
            return { ...prevTooRequest, 
                projcode: tooItem?.ProjCode || '',
                piid: tooItem?.PiId || 0,
                instrument: allowed ? prevTooRequest.instrument : '' };
        });
    }

    // Load a saved ToO request: populate its program and move the date picker to its observing date.
    const load_too_request = (tooReq: TooRequest) => {
        const loaded = to_lower_case_keys(tooReq) as TooRequest;
        const obsdate = dayjs(loaded.obsdate);
        if (obsdate.isValid()) {
            loaded.obsdate = obsdate.format('YYYY-MM-DD');
            if (!obsdate.isSame(date, 'day')) setDate(obsdate);
        }
        setTooRequest(loaded);
        setSelectedTooItem(tooItems.find(tooItem => tooItem.ProjCode === loaded.projcode) ?? null);
    }

    // Interrupted program is read-only: derived from the schedule, instrument, observing date and start time.
    // Only recompute once the loaded schedule is for this ToO's observing date.
    const scheduleLoadedForObsdate = schedule.some(item => dayjs(item.Date).format('YYYY-MM-DD') === tooRequest.obsdate);
    useEffect(() => {
        if (!scheduleLoadedForObsdate) return;
        const interruptproj = find_interrupted_program(schedule, instrumentsStatusResp, tooRequest.instrument, tooRequest.obsdate, tooRequest.starttime)?.ProjCode ?? '';
        setTooRequest(prevTooRequest => prevTooRequest.interruptproj === interruptproj ? prevTooRequest : { ...prevTooRequest, interruptproj });
    }, [schedule, instrumentsStatusResp, scheduleLoadedForObsdate, tooRequest.instrument, tooRequest.obsdate, tooRequest.starttime]);

    // Report the projected ToO time block so the schedule panel can overlay it on the instrument's telescope.
    useEffect(() => {
        if (!tooRequest.instrument || !tooRequest.obsdate || !tooRequest.starttime || !DURATION_RE.test(tooRequest.duration ?? '')) {
            setTooWindow(null);
            return;
        }
        setTooWindow({
            telNr: instrumentsStatusResp[tooRequest.instrument]?.TelNr,
            obsdate: tooRequest.obsdate,
            starttime: tooRequest.starttime,
            duration: tooRequest.duration,
        });
    }, [setTooWindow, instrumentsStatusResp, tooRequest.instrument, tooRequest.obsdate, tooRequest.starttime, tooRequest.duration]);



    const clear_form = () => {
        // Keep the observing date, start time, etc. so derived fields (interrupted program) can be recomputed.
        setTooRequest(new_too_request());
        setSelectedTooItem(null);
    }

    const refresh_too_requests = async () => {
        try {
            const data = await get_too_requests(semester, obsid);
            if (Array.isArray(data)) {
                console.log('Fetched ToO Requests:', data);
                const newTooRequests = data.map((tooReq: TooRequest) => {
                    // Convert obsdate to YYYY-MM-DD format if it's not already
                    return to_lower_case_keys(tooReq) as TooRequest
                })
                setTooRequests(newTooRequests);
                return newTooRequests;
            }
        } catch (error) {
            console.error('Error fetching TOOs:', error);
        }
    }

    useEffect(() => {
        const fetchToos = async () => {
            console.log('TooForm component mounted with target:');
            try {
                const data = await get_too_items(semester, obsid);
                console.log('Fetched ToO Line Items:', data);
                setTooItems(data);
                select_program(data.length > 0 ? data[0] : null);
            } catch (error) {
                console.error('Error fetching TOOs:', error);
            }
            refresh_too_requests();

        };
        fetchToos();
    }, [semester, obsid]);

    useEffect(() => {
        refresh_too_requests();
    }, [tooSavedTrigger]);


    const call_save_too_request = async (action: ActionType) => {
        console.log('Saving ToO request with the following details:');
        console.log('too:', tooRequest, 'action:', action);
        let respjson;
        try {
            respjson = await submit_too_request({ ...tooRequest, action, skipsubmitwarnings: 1 });
        } catch (error) {
            notifyError(error, 'Failed to save ToO request');
            return;
        }
        if (respjson.status !== 'success') {
            throw new Error('Failed to save ToO request: ' + respjson.message);
        }
        if (respjson.tooid) {
            setTooRequest(prevTooRequest => ({ ...prevTooRequest, tooid: respjson.tooid, reqstatus: respjson.reqstatus }));
        }

        //update the too requests list
        setTooSavedTrigger(prev => prev + 1);
        console.log('ToO request saved successfully.');
        if (action === 'submit') {
            const tooid = respjson.tooid ?? tooRequest.tooid;
            notifySuccess(tooid ? `ToO request ${tooid} submitted successfully` : 'ToO request submitted successfully');
        }
    }

    const call_too_delete = async (tooRequest: TooRequest) => {
        console.log('Deleting ToO request with the following details:');
        if (!tooRequest.tooid) return;
        try {
            await delete_too_request(tooRequest.tooid);
        } catch (error) {
            notifyError(error, 'Failed to delete ToO request');
            return;
        }
        console.log('ToO request deleted successfully.');
        //update the too requests list to exclude the deleted too
        setTooSavedTrigger(prev => prev + 1);
        setTooRequest(prevTooRequest => ({ ...prevTooRequest, tooid: undefined, reqstatus: undefined }));
    }

    const call_too_cancel = async (tooRequest: TooRequest) => {
        console.log('Cancelling ToO request with the following details:');
        let respjson;
        try {
            respjson = await submit_too_cancel(tooRequest.tooid ?? '', 'cancelled via online interface');
        } catch (error) {
            notifyError(error, 'Failed to cancel ToO request');
            return;
        }
        if (respjson.status !== 'success') {
            notifyError(respjson.message || `status: ${respjson.status}`, 'Failed to cancel ToO request');
            return;
        }
        console.log('Received cancelled resp:', respjson);
        setTooRequest(prevTooRequest => ({ ...prevTooRequest, reqstatus: 'cancelled' }));
        setTooSavedTrigger(prev => prev + 1);
        console.log('ToO request cancelled successfully.');
    }

    const projCodes = tooItems.map(tooItem => tooItem.ProjCode);
    // A program must be chosen before any other ToO information can be entered.
    const noProgram = !selectedTooItem;
    // An interrupt type is selectable only if the program has hours of that type remaining.
    const interruptHoursRemaining: Record<InterruptType, number> = {
        institution: Number(selectedTooItem?.HoursRemainInstitution ?? 0),
        partner: Number(selectedTooItem?.HoursRemainPartner ?? 0),
    };
    // Instruments the selected program may use. The program lists names like "KCWI" or "LRIS"; the readiness
    // table keys can be more specific ("LRIS-ADC"), so match on either the key or its base instrument name.
    const programInstruments = Object.entries(instrumentsStatusResp)
        .filter(([key]) => program_allows_instrument(selectedTooItem, instrumentsStatusResp, key))
        .map(([key, status]) => ({ inst: key, ready: !!status.TooReady }));
    // Selectable: allowed by the program AND marked ToO Ready in the Instrument ToO Readiness table.
    const readyInstruments = programInstruments.filter(pi => pi.ready).map(pi => pi.inst);
    // A ToO can only be submitted with a program instrument marked ToO Ready for the observing date.
    const instrumentNotReady = !!tooRequest.instrument && !readyInstruments.includes(tooRequest.instrument);
    const validDuration = DURATION_RE.test(tooRequest.duration ?? '') && tooRequest.duration !== '0:00:00';
    const incompleteTooRequest = !tooRequest.projcode || !tooRequest.instrument || !tooRequest.obsdate || !tooRequest.starttime || !validDuration || !tooRequest.interruptproj || !tooRequest.interrupttype;
    const submitMsg = ['scheduled', 'cancelled'].includes(tooRequest.reqstatus ?? '') ? 'Edit ToO' : tooRequest.reqstatus === 'draft' ? 'Edit ToO Draft' : 'Create ToO'
    const isSubmitted = tooRequest.reqstatus === 'scheduled';
    const isDraft = tooRequest.reqstatus === 'draft'; // only drafts can be submitted
    const isCancelled = tooRequest.reqstatus === 'canceled';
    const saveType: ActionType = isSubmitted ? 'edit' : 'draft'

    return (
        <Stack sx={{
            display: 'flex',
            // no flexWrap here: in a wrapping column the panel sizes to its content, so the rows below would never wrap
        }}
            justifyContent='center'
            maxWidth='100%'
        >
            <StyledPaper
            >
                <Box>
                    <Typography variant="h5" align="center" sx={{ marginBottom: '16px' }}>
                        ToO Form
                    </Typography>
                    <Stack sx={{ marginBottom: '24px' }} width="100%" direction="column" justifyContent='center' spacing={2}>
                        <Stack sx={{ marginBottom: '24px', flexWrap: 'wrap' }} useFlexGap width="100%" direction="row" justifyContent='center' spacing={2}>
                            <DayjsDatePicker
                                date={date}
                                setDate={setDate}
                            />
                        </Stack>
                        <Stack sx={{ flexWrap: 'wrap' }} useFlexGap width="100%" direction="row" justifyContent='center' spacing={2}>
                            <Tooltip title={'Select existing ToO Request to edit/view'} placement='right'>
                                <FormControl fullWidth sx={{ width: 150, alignSelf: "center" }}>
                                    <InputLabel id="select-too-request">Select ToO</InputLabel>
                                    <Select
                                        labelId="select-too-request"
                                        id="select-too-request"
                                        required
                                        value={tooRequest?.tooid ? tooRequest.target + '-' + tooRequest.tooid : ''}
                                        label="Program Id"
                                        onChange={(event) => {
                                            const tooReq = tooRequests.find(tooRequest => tooRequest.target + '-' + tooRequest.tooid === event.target.value);
                                            console.log('Selected value:', event, tooRequests, tooReq);

                                            if (tooReq) {
                                                console.log('Selected ToO Request:', tooReq);
                                                load_too_request(tooReq);
                                            }
                                        }}
                                    >
                                        {tooRequests && tooRequests.map(tooRequest => (
                                            <MenuItem key={tooRequest.tooid} value={tooRequest.target + '-' + tooRequest.tooid}>{tooRequest.target + '-' + tooRequest.tooid}</MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                            </Tooltip>
                            <Tooltip title={'select ToO program id'} placement='right'>
                                <FormControl fullWidth sx={{ width: 150, alignSelf: "center" }}>
                                    <InputLabel
                                        id="select-program-id">Program ID</InputLabel>
                                    <Select
                                        labelId="select-program-id"
                                        id="select-program-id"
                                        required
                                        value={selectedTooItem?.ProjCode || ''}
                                        label="Program Id"
                                        onChange={(event) => {
                                            const tooItem = tooItems.find(tooItem => tooItem.ProjCode === event.target.value);
                                            if (tooItem) {
                                                select_program(tooItem)
                                            }
                                        }}
                                    >
                                        {projCodes.map(code => (
                                            <MenuItem key={code} value={code}>{code}</MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                            </Tooltip>
                            <Button
                                variant="contained"
                                onClick={clear_form}
                                sx={{ width: 150, alignSelf: "center" }}
                            >
                                Clear Form
                            </Button>
                        </Stack>
                    </Stack>
                    <Stack sx={{ marginBottom: '24px', flexWrap: 'wrap' }} useFlexGap width="100%" direction="row" justifyContent='center' spacing={2}>
                        <Typography variant="h6" sx={{ alignSelf: 'center' }}>
                            {`Remaining Institution Hours: ${selectedTooItem?.HoursRemainInstitution || '0'}`}
                        </Typography>
                        <Typography variant="h6" sx={{ alignSelf: 'center' }}>
                            {`Remaining Partner Hours: ${selectedTooItem?.HoursRemainPartner || '0'}`}
                        </Typography>
                        {selectedTooItem?.InterruptList &&
                            <Typography variant="h6" sx={{ alignSelf: 'center' }}>
                                {`Can Interrupt Institutions: ${selectedTooItem?.InterruptList || ''}`}
                            </Typography>
                        }
                    </Stack>
                    <Stack sx={{ marginBottom: '24px', flexWrap: 'wrap' }} useFlexGap width="100%" direction="row" justifyContent='center' spacing={2}>
                        <Tooltip title={'Enter Target Name'} placement='right'>
                            <TextField
                                sx={{ width: 250, alignSelf: "center" }}
                                label="Target Name"
                                disabled={noProgram}
                                slotProps={{ inputLabel: { shrink: tooRequest.target ? true : false } }}
                                value={tooRequest.target ?? ''}
                                onChange={(evt) => setTooRequest(prevTooRequest => ({ ...prevTooRequest, target: evt.target.value }))}
                            />
                        </Tooltip>
                        <Tooltip title={'select Interrupt type'} placement='right'>
                            <FormControl fullWidth disabled={noProgram} sx={{ width: 250, alignSelf: "center" }}>
                                <InputLabel id="interrupt-type">Interrupt type</InputLabel>
                                <Select
                                    labelId="select-interrupt-type"
                                    id="select-interrupt-type"
                                    value={tooRequest.interrupttype ?? ''} //empty string needed to programatically display set value
                                    label="Interrupt Type"
                                    onChange={(evt) => {
                                        console.log('Selected Interrupt Type:', evt.target.value);
                                        setTooRequest(prevTooRequest => (
                                            console.log('Previous ToO State:', prevTooRequest, prevTooRequest.interrupttype === evt.target.value),
                                            {
                                                ...prevTooRequest,
                                                interrupttype: evt.target.value as InterruptType,
                                            }
                                        ));
                                    }}
                                >
                                    {INTERRUPT_TYPES.map(it => (
                                        <MenuItem key={it} value={it} disabled={!(interruptHoursRemaining[it] > 0)}>
                                            {it}
                                        </MenuItem>
                                    ))}
                                </Select>
                            </FormControl>
                        </Tooltip>
                        <Tooltip title={'select Instrument'} placement='right'>
                            <FormControl fullWidth disabled={noProgram} sx={{ width: 250, alignSelf: "center" }}>
                                <InputLabel id="select-instrument">Instrument</InputLabel>
                                <Select
                                    labelId="select-instrument"
                                    id="select-instrument"
                                    value={tooRequest.instrument ?? ''}
                                    required
                                    error={instrumentNotReady}
                                    label="Instrument"
                                    onChange={(evt) => {
                                        setTooRequest(prevTooRequest => ({
                                            ...prevTooRequest,
                                            instrument: evt.target.value,
                                        }));
                                    }}
                                >
                                    {programInstruments.map(({ inst, ready }) => (
                                        <MenuItem key={inst} value={inst} disabled={!ready}>
                                            {ready ? inst : `${inst} (not ToO ready)`}
                                        </MenuItem>
                                    ))}
                                    {/* keep a loaded ToO's instrument displayable even if the program no longer allows it */}
                                    {tooRequest.instrument && !programInstruments.some(pi => pi.inst === tooRequest.instrument) && (
                                        <MenuItem key={tooRequest.instrument} value={tooRequest.instrument} disabled>{`${tooRequest.instrument} (not allowed for program)`}</MenuItem>
                                    )}
                                </Select>
                            </FormControl>
                        </Tooltip>
                        <Tooltip title={'Scheduled program on the instrument\'s telescope at the observing date and start time'} placement='right'>
                            <TextField
                                id="interrupted-program"
                                sx={{ width: 250, alignSelf: "center" }}
                                label="Interrupted Program"
                                value={tooRequest.interruptproj ?? ''}
                                placeholder={tooRequest.instrument ? 'No scheduled program' : 'Select instrument'}
                                slotProps={{ inputLabel: { shrink: true }, input: { readOnly: true } }}
                            />
                        </Tooltip>
                        <Tooltip title={'Select Observer Location'} placement='right'>
                            <FormControl fullWidth disabled={noProgram} sx={{ width: 250, alignSelf: "center" }}>
                                <InputLabel id="observer-location">Observer Location</InputLabel>
                                <Select
                                    labelId="select-observer-location"
                                    id="select-observer-location"
                                    value={tooRequest.obslocation ?? ''}
                                    label="Observer Location"
                                    onChange={(evt) => {
                                        setTooRequest(prevTooRequest => ({
                                            ...prevTooRequest,
                                            obslocation: evt.target.value,
                                        }));
                                    }}
                                >
                                    {OBSERVER_LOCATIONS.map(ol => (
                                        <MenuItem key={ol} value={ol}>{ol}</MenuItem>
                                    ))}
                                </Select>
                            </FormControl>
                        </Tooltip>
                        <TextField
                            slotProps={{ inputLabel: { shrink: true } }}
                            sx={{ width: 250, alignSelf: "center" }}
                            label="Request Status"
                            value={tooRequest.reqstatus ?? ''}
                        />
                        <Tooltip title={'Include any notes'} placement='right'>
                            <FormControl fullWidth sx={{ width: 250, alignSelf: "center" }}>
                                <TextField
                                    id="notes"
                                    label="Notes"
                                    disabled={noProgram}
                                    slotProps={{ inputLabel: { shrink: tooRequest.pinotes ? true : false } }}
                                    placeholder="Enter any notes here"
                                    multiline
                                    variant="outlined"
                                    value={tooRequest.pinotes ?? ''}
                                    onChange={(evt) => {
                                        setTooRequest(prevTooRequest => ({
                                            ...prevTooRequest,
                                            pinotes: evt.target.value,
                                        }));
                                    }}
                                />
                            </FormControl>
                        </Tooltip>
                    </Stack>
                    <Stack sx={{ marginBottom: '24px', flexWrap: 'wrap' }} useFlexGap width="100%" direction="row" justifyContent='center' spacing={2}>
                        <Tooltip title={'ToO duration as H:MM:SS'} placement='right'>
                            <TextField
                                sx={{ width: 250, alignSelf: "center" }}
                                label="Duration (H:MM:SS)"
                                disabled={noProgram}
                                value={tooRequest.duration ?? ''}
                                placeholder="1:00:00"
                                slotProps={{ inputLabel: { shrink: true } }}
                                error={!!tooRequest.duration && !validDuration}
                                helperText={tooRequest.duration && !validDuration ? 'Use H:MM:SS, e.g. 1:30:00' : ' '}
                                onChange={(evt) => setTooRequest(prevTooRequest => ({ ...prevTooRequest, duration: evt.target.value }))}
                            />
                        </Tooltip>
                        <StartTimePicker
                            disabled={noProgram}
                            date={date}
                            time={tooRequest.starttime}
                            setTime={(time) => setTooRequest(prevTooRequest => ({ ...prevTooRequest, starttime: time }))}
                        />
                        <Tooltip title={'Select Flexibility'} placement='right'>
                            <FormControl fullWidth disabled={noProgram} sx={{ width: 250, alignSelf: "center" }}>
                                <InputLabel id="flex-time">Flexibility</InputLabel>
                                <Select
                                    labelId="select-flex-time"
                                    id="select-flex-time"
                                    value={tooRequest.flextime ?? ''}
                                    label="Flexibility"
                                    onChange={(evt) => {
                                        setTooRequest(prevTooRequest => ({
                                            ...prevTooRequest,
                                            flextime: evt.target.value,
                                        }));
                                    }}
                                >
                                    {FLEXIBILITY_OPTIONS.map(fo => (
                                        <MenuItem key={fo} value={fo}>{fo}</MenuItem>
                                    ))}
                                </Select>
                                <FormHelperText>{' '}</FormHelperText>{/* reserve helper-text space so the row stays level */}
                            </FormControl>
                        </Tooltip>
                    </Stack>
                    <Stack direction="row" justifyContent="center" spacing={2} useFlexGap sx={{ paddingBottom: '16px', flexWrap: 'wrap' }}>
                        <Tooltip title={!isSubmitted ? 'Save ToO request draft' : 'Only draft/cancelled ToOs can be edited'}>
                            <span>
                                <Button
                                    variant="contained"
                                    onClick={() => call_save_too_request(saveType)}
                                    disabled={incompleteTooRequest || isSubmitted }
                                >
                                    {submitMsg}
                                </Button>
                            </span>
                        </Tooltip>
                        <Tooltip title={
                            tooRequest.tooid && !isDraft ? `Only draft ToO requests can be submitted (status: ${tooRequest.reqstatus || 'unknown'})`
                                : instrumentNotReady ? `${tooRequest.instrument} is not allowed for ${tooRequest.projcode || 'this program'} or not ToO ready on ${tooRequest.obsdate}; cannot submit`
                                    : 'Submit ToO request'
                        }>
                            {/* span lets the tooltip show while the button is disabled */}
                            <span>
                                <Button
                                    variant="contained"
                                    onClick={() => call_save_too_request('submit')}
                                    disabled={!tooRequest.tooid || !isDraft || instrumentNotReady}
                                >
                                    Submit ToO
                                </Button>
                            </span>
                        </Tooltip>
                        <Tooltip title={!isCancelled ? 'Cancel ToO request' : 'Cannot cancel already cancelled ToO request'}>
                            <span>
                                <Button
                                    variant="contained"
                                    onClick={() => {
                                        call_too_cancel(tooRequest);
                                    }}
                                    disabled={!tooRequest.tooid || !isSubmitted}
                                >
                                    Cancel ToO
                                </Button>
                            </span>
                        </Tooltip>
                        <Tooltip title={isSubmitted ? 'Submitted ToO requests cannot be deleted' : 'Delete ToO request'}>
                            {/* span lets the tooltip show while the button is disabled */}
                            <span>
                                <Button
                                    variant="contained"
                                    onClick={() => {
                                        call_too_delete(tooRequest);
                                    }}
                                    disabled={!tooRequest.tooid || isSubmitted}
                                >
                                    Delete ToO
                                </Button>
                            </span>
                        </Tooltip>
                        <TooInterruptDialogButton tooRequest={tooRequest} userinfo={userinfo} />
                    </Stack>
                </Box>
            </StyledPaper>
        </Stack >
    )
}
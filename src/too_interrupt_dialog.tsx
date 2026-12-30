import * as React from 'react';
import Button from '@mui/material/Button';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import DialogTitle from '@mui/material/DialogTitle';
import Dialog from '@mui/material/Dialog';
import Typography from '@mui/material/Typography';
import Tooltip from '@mui/material/Tooltip';
import { get_too_can_interrupt, type TooRequest, type TooInterruptResult, type UserInfo } from './api/api_root';
import { useSnackbar } from './snackbar';


export interface TooInterruptDialogProps {
    open: boolean;
    onClose: () => void;
    interruptResult: TooInterruptResult | null;
}

function TooInterruptDialog(props: TooInterruptDialogProps) {
    const { onClose, interruptResult, open } = props;

    const handleClose = () => {
        onClose();
    };


    return (
        <Dialog onClose={handleClose} open={open}>
            <DialogTitle>Can ToO Interrupt?</DialogTitle>
            {interruptResult ? (
                <div>
                    <List>
                        {interruptResult.programs.map((program, index) => (

                            <>
                                <Typography variant="h6" component="div" sx={{ padding: '8px' }}>
                                    This ToO {program.InstitutionInterrupt === "no" && program.PartnerInterrupt === "no" ? "cannot" : "can"} interrupt the following program:
                                </Typography>
                                <ListItem key={index}>
                                    <ListItemText
                                        primary={`Program: ${program.ProjCode} | Instrument: ${program.Instrument} | Date: ${program.Date} | Start Time: ${program.StartTime} | End Time: ${program.EndTime}`}
                                        secondary={
                                            <>
                                                <p>
                                                    {program.InstitutionInterrupt && (
                                                        <Typography component="span" variant="body2" color="error">
                                                            Institution Interrupt:<br />{program.InstitutionReason.join(' ')}
                                                        </Typography>
                                                    )}
                                                </p>
                                                <p>
                                                    {program.PartnerInterrupt && (
                                                        <Typography component="span" variant="body2" color="error">
                                                            Partner Interrupt:<br />{program.PartnerReason.join(' ')}
                                                        </Typography>
                                                    )}
                                                </p>
                                                <p>
                                                    {program.IsSwitch && (
                                                        <Typography component="span" variant="body2" color="primary">
                                                            (This is a switch)
                                                        </Typography>
                                                    )}
                                                </p>
                                            </>
                                        }
                                    />
                                </ListItem>
                            </>
                        ))}
                    </List>
                </div>
            ) : (
                <Typography variant="h6" component="div" sx={{ padding: '16px' }}>
                    Loading...
                </Typography>
            )}
        </Dialog>
    );
}

interface Props {
    tooRequest: TooRequest;
    userinfo: UserInfo;
}

export const TooInterruptDialogButton = (props: Props) => {
    const { tooRequest, userinfo } = props;
    const [open, setOpen] = React.useState(false);
    const { notifyError } = useSnackbar();
    const [interruptResult, setInterruptResult] = React.useState<TooInterruptResult | null>(null);

    const call_too_can_interrupt = async (tooReq: TooRequest) => {
        console.log('Calling too_can_interrupt with:', tooReq);
        const semid = tooReq.semester + '_' + tooReq.projcode;
        try {
            const res = await get_too_can_interrupt({
                semid,
                obsid: Number(userinfo.Id).toString(),
                instr: tooReq.instrument,
                date: tooReq.obsdate,
                duration: tooReq.duration,
                starttime: tooReq.starttime,
            });
            setInterruptResult(res)
            console.log('Response from can_interrupt:', res);
        } catch (error) {
            notifyError(error, 'Failed to validate ToO request');
        }
    }


    const handleClickOpen = () => {
        call_too_can_interrupt(tooRequest);
        setOpen(true);
    };

    const handleClose = () => {
        setOpen(false);
    };

    return (
        <>
            <Tooltip title={'Validate ToO request'}>
                <Button
                    variant="contained"
                    onClick={handleClickOpen}
                    disabled={!tooRequest.tooid}
                >
                    Validate ToO Request
                </Button>
            </Tooltip>
            <TooInterruptDialog
                open={open}
                interruptResult={interruptResult}
                onClose={handleClose}
            />
        </>
    );
}
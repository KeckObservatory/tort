import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Alert, Snackbar, type AlertColor } from '@mui/material';
import { error_message } from './api/api_root';

interface SnackbarApi {
    // Shows a failed request's reason; pass the caught error, or a message string.
    notifyError: (error: unknown, context?: string) => void;
    // Confirms that an action succeeded.
    notifySuccess: (message: string) => void;
}

const SnackbarContext = createContext<SnackbarApi>({ notifyError: () => { }, notifySuccess: () => { } });

// eslint-disable-next-line react-refresh/only-export-components
export const useSnackbar = () => useContext(SnackbarContext);

export const SnackbarProvider = ({ children }: { children: ReactNode }) => {
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState('');
    const [severity, setSeverity] = useState<AlertColor>('error');

    const show = useCallback((text: string, level: AlertColor) => {
        setMessage(text);
        setSeverity(level);
        setOpen(true);
    }, []);

    const api = useMemo<SnackbarApi>(() => ({
        notifyError: (error, context) => {
            console.error(context ?? 'Request failed:', error);
            const reason = typeof error === 'string' ? error : error_message(error);
            show(context ? `${context}: ${reason}` : reason, 'error');
        },
        notifySuccess: (text) => show(text, 'success'),
    }), [show]);

    const handleClose = (_event?: unknown, reason?: string) => {
        if (reason === 'clickaway') return; // keep the message up until it times out or is dismissed
        setOpen(false);
    };

    return (
        <SnackbarContext.Provider value={api}>
            {children}
            <Snackbar
                open={open}
                autoHideDuration={severity === 'success' ? 4000 : 8000}
                onClose={handleClose}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            >
                <Alert onClose={handleClose} severity={severity} variant="filled" sx={{ width: '100%', whiteSpace: 'pre-line' }}>
                    {message}
                </Alert>
            </Snackbar>
        </SnackbarContext.Provider>
    );
};

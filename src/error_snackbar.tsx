import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Alert, Snackbar } from '@mui/material';
import { error_message } from './api/api_root';

// Shows a failed request's reason; pass the caught error, or a message string.
type NotifyError = (error: unknown, context?: string) => void;

const ErrorSnackbarContext = createContext<NotifyError>(() => { });

// eslint-disable-next-line react-refresh/only-export-components
export const useErrorSnackbar = () => useContext(ErrorSnackbarContext);

export const ErrorSnackbarProvider = ({ children }: { children: ReactNode }) => {
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState('');

    const notifyError = useCallback<NotifyError>((error, context) => {
        console.error(context ?? 'Request failed:', error);
        const reason = typeof error === 'string' ? error : error_message(error);
        setMessage(context ? `${context}: ${reason}` : reason);
        setOpen(true);
    }, []);

    const handleClose = (_event?: unknown, reason?: string) => {
        if (reason === 'clickaway') return; // keep the message up until it times out or is dismissed
        setOpen(false);
    };

    return (
        <ErrorSnackbarContext.Provider value={notifyError}>
            {children}
            <Snackbar
                open={open}
                autoHideDuration={8000}
                onClose={handleClose}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            >
                <Alert onClose={handleClose} severity="error" variant="filled" sx={{ width: '100%', whiteSpace: 'pre-line' }}>
                    {message}
                </Alert>
            </Snackbar>
        </ErrorSnackbarContext.Provider>
    );
};

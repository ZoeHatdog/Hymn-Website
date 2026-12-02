module.exports = {
    apps: [
        {
            name: "hymn-website-api",
            cwd: "/home/ubuntu/hymn-website/web-app/api/",
            exec_mode: "fork",
            error_file: "/var/log/hymn-website-api-error.log",
            out_file: "/var/log/hymn-website-api-output.log",
            log_date_format: "YYYY-MM-DD HH:mm:ss",
            log_file_count: 5,
            log_file_max_size: 50 * 1024 * 1024,
            log_file_compress: true,
            log_file_rotate: true,
            log_file_rotate_count: 5,
            watch: false,
        }
    ]
}
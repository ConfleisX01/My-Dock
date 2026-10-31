import * as motion from "motion/react-client";

export default function Dock() {
    return (
        <motion.div
            className="bg-black/50 border border-white/10 p-2"
            style={{
                width: 120,
                height: 32,
                borderRadius: 100
            }}
        >
            Dock
        </motion.div>
    )
}